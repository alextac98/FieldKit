package expo.modules.fieldsensors

import android.annotation.SuppressLint
import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.location.GnssMeasurementRequest
import android.location.GnssMeasurementsEvent
import android.location.GnssStatus
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedWriter
import java.io.File
import java.io.FileWriter
import java.util.concurrent.Executor

class StartOptions : Record {
  @Field val imuRateHz: Double = 50.0
  @Field val logPath: String? = null
  @Field val rawGnss: Boolean = true
}

/**
 * Streams GNSS fixes (straight from the GPS chip, not the fused provider),
 * linear acceleration and gyroscope samples, GNSS status and — when the phone
 * supports it — raw GNSS measurements. Everything is timestamped on the
 * elapsedRealtime clock and optionally written to a JSON Lines log.
 */
class FieldSensorsModule : Module() {
  private var thread: HandlerThread? = null
  private var handler: Handler? = null
  private var running = false

  private var locationManager: LocationManager? = null
  private var sensorManager: SensorManager? = null

  private val bufLock = Any()
  private var accBuf = ArrayList<Double>(512)
  private var gyroBuf = ArrayList<Double>(512)

  private val logLock = Any()
  private var log: BufferedWriter? = null

  // Fallback gravity filter when TYPE_LINEAR_ACCELERATION is missing.
  private var useRawAccel = false
  private val gravity = DoubleArray(3)
  private var gravityInit = false

  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("No React context")

  private fun nowSec(): Double = SystemClock.elapsedRealtimeNanos() / 1e9

  override fun definition() = ModuleDefinition {
    Name("FieldSensors")

    Events("onLocation", "onMotion", "onGnssStatus", "onError")

    Function("isAvailable") { true }

    Function("now") { nowSec() }

    Function("logEvent") { json: String ->
      writeLine(json)
    }

    AsyncFunction("requestTemporaryFullAccuracyAsync") { _: String ->
      "full"
    }

    AsyncFunction("startAsync") { options: StartOptions ->
      start(options)
    }

    AsyncFunction("stopAsync") {
      stop()
    }

    OnDestroy {
      stop()
    }
  }

  // ---- lifecycle -----------------------------------------------------------

  private fun start(options: StartOptions) {
    if (running) stop()
    running = true
    val t = HandlerThread("FieldSensors").apply { start() }
    thread = t
    val h = Handler(t.looper)
    handler = h

    options.logPath?.let { openLog(it) }
    startImu(options.imuRateHz, h)
    writeLine(metaLine().toString())
    startLocation(h)
    if (options.rawGnss) startRawGnss(h)
    h.postDelayed(flushTask, 200)
  }

  private fun stop() {
    if (!running) return
    running = false
    handler?.removeCallbacks(flushTask)
    try {
      sensorManager?.unregisterListener(sensorListener)
    } catch (_: Throwable) {}
    try {
      locationManager?.removeUpdates(locationListener)
    } catch (_: Throwable) {}
    try {
      locationManager?.unregisterGnssStatusCallback(statusCallback)
    } catch (_: Throwable) {}
    try {
      locationManager?.unregisterGnssMeasurementsCallback(measurementsCallback)
    } catch (_: Throwable) {}
    flushMotion()
    synchronized(logLock) {
      try {
        log?.flush()
        log?.close()
      } catch (_: Throwable) {}
      log = null
    }
    thread?.quitSafely()
    thread = null
    handler = null
  }

  // ---- logging -------------------------------------------------------------

  private fun openLog(path: String) {
    val clean = if (path.startsWith("file://")) android.net.Uri.parse(path).path ?: path else path
    try {
      val f = File(clean)
      f.parentFile?.mkdirs()
      synchronized(logLock) { log = BufferedWriter(FileWriter(f, true), 1 shl 16) }
    } catch (e: Throwable) {
      emitError("Could not open log: ${e.message}")
    }
  }

  private fun writeLine(line: String) {
    synchronized(logLock) {
      val w = log ?: return
      try {
        w.write(line)
        w.write("\n")
      } catch (_: Throwable) {}
    }
  }

  private fun metaLine(): JSONObject = JSONObject().apply {
    put("k", "meta")
    put("platform", "android")
    put("manufacturer", Build.MANUFACTURER)
    put("model", Build.MODEL)
    put("sdk", Build.VERSION.SDK_INT)
    put("clock", "elapsedRealtime")
    put("startedAt", System.currentTimeMillis())
    put("linearAccel", !useRawAccel)
  }

  private fun emitError(message: String) {
    sendEvent("onError", mapOf("message" to message))
  }

  // ---- IMU -----------------------------------------------------------------

  private fun startImu(rateHz: Double, h: Handler) {
    val sm = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    sensorManager = sm
    val periodUs = (1_000_000.0 / rateHz.coerceIn(5.0, 200.0)).toInt()
    var accel = sm.getDefaultSensor(Sensor.TYPE_LINEAR_ACCELERATION)
    useRawAccel = accel == null
    if (accel == null) accel = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
    gravityInit = false
    if (accel != null) sm.registerListener(sensorListener, accel, periodUs, h)
    else emitError("No accelerometer")
    sm.getDefaultSensor(Sensor.TYPE_GYROSCOPE)?.let { sm.registerListener(sensorListener, it, periodUs, h) }
  }

  private val sensorListener = object : SensorEventListener {
    override fun onSensorChanged(event: SensorEvent) {
      val t = event.timestamp / 1e9
      val v = event.values
      when (event.sensor.type) {
        Sensor.TYPE_LINEAR_ACCELERATION -> addSample(accBuf, t, v[0].toDouble(), v[1].toDouble(), v[2].toDouble())
        Sensor.TYPE_ACCELEROMETER -> {
          // Remove gravity with a simple low-pass filter.
          if (!gravityInit) {
            for (i in 0..2) gravity[i] = v[i].toDouble()
            gravityInit = true
          }
          val a = 0.9
          for (i in 0..2) gravity[i] = a * gravity[i] + (1 - a) * v[i]
          addSample(accBuf, t, v[0] - gravity[0], v[1] - gravity[1], v[2] - gravity[2])
        }
        Sensor.TYPE_GYROSCOPE -> addSample(gyroBuf, t, v[0].toDouble(), v[1].toDouble(), v[2].toDouble())
      }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
  }

  private fun addSample(buf: ArrayList<Double>, t: Double, x: Double, y: Double, z: Double) {
    synchronized(bufLock) {
      buf.add(t); buf.add(x); buf.add(y); buf.add(z)
    }
  }

  private val flushTask = object : Runnable {
    override fun run() {
      flushMotion()
      synchronized(logLock) {
        try {
          log?.flush()
        } catch (_: Throwable) {}
      }
      if (running) handler?.postDelayed(this, 200)
    }
  }

  private fun flushMotion() {
    val acc: ArrayList<Double>
    val gyro: ArrayList<Double>
    synchronized(bufLock) {
      if (accBuf.isEmpty() && gyroBuf.isEmpty()) return
      acc = accBuf
      gyro = gyroBuf
      accBuf = ArrayList(512)
      gyroBuf = ArrayList(512)
    }
    if (log != null) {
      val o = JSONObject()
      o.put("k", "imu")
      o.put("acc", JSONArray(acc))
      o.put("gyro", JSONArray(gyro))
      writeLine(o.toString())
    }
    sendEvent("onMotion", mapOf("acc" to acc, "gyro" to gyro))
  }

  // ---- location ------------------------------------------------------------

  @SuppressLint("MissingPermission")
  private fun startLocation(h: Handler) {
    val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    locationManager = lm
    if (!lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
      emitError("GPS is turned off. Turn on Location in system settings.")
    }
    try {
      lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 0L, 0f, locationListener, h.looper)
      lm.registerGnssStatusCallback(statusCallback, h)
    } catch (e: SecurityException) {
      emitError("Location permission missing")
    } catch (e: Throwable) {
      emitError("Could not start GPS: ${e.message}")
    }
  }

  private val locationListener = object : LocationListener {
    override fun onLocationChanged(location: Location) {
      handleLocation(location)
    }

    // Older Android versions call these; they're abstract there.
    @Deprecated("Deprecated in Java")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
    override fun onProviderEnabled(provider: String) {}
    override fun onProviderDisabled(provider: String) {
      emitError("GPS was turned off")
    }
  }

  private fun handleLocation(l: Location) {
    val t = l.elapsedRealtimeNanos / 1e9
    val speedAcc = if (Build.VERSION.SDK_INT >= 26 && l.hasSpeedAccuracy()) l.speedAccuracyMetersPerSecond.toDouble() else null
    val course = if (l.hasBearing()) l.bearing.toDouble() else null
    val courseAcc = if (Build.VERSION.SDK_INT >= 26 && l.hasBearingAccuracy()) l.bearingAccuracyDegrees.toDouble() else null
    val m = mapOf(
      "t" to t,
      "lat" to l.latitude,
      "lon" to l.longitude,
      "alt" to (if (l.hasAltitude()) l.altitude else null),
      "hAcc" to (if (l.hasAccuracy()) l.accuracy.toDouble() else 50.0),
      "speed" to (if (l.hasSpeed()) l.speed.toDouble() else null),
      "speedAcc" to speedAcc,
      "course" to course,
      "courseAcc" to courseAcc,
    )
    if (log != null) {
      val o = JSONObject()
      o.put("k", "loc")
      o.put("t", t)
      o.put("lat", l.latitude)
      o.put("lon", l.longitude)
      o.put("alt", m["alt"] ?: JSONObject.NULL)
      o.put("hAcc", m["hAcc"])
      o.put("spd", m["speed"] ?: JSONObject.NULL)
      o.put("spdAcc", speedAcc ?: JSONObject.NULL)
      o.put("crs", course ?: JSONObject.NULL)
      o.put("crsAcc", courseAcc ?: JSONObject.NULL)
      writeLine(o.toString())
    }
    sendEvent("onLocation", m)
  }

  private val statusCallback = object : GnssStatus.Callback() {
    override fun onSatelliteStatusChanged(status: GnssStatus) {
      var used = 0
      var cn0Sum = 0.0
      var dual = false
      var anyFreq = false
      for (i in 0 until status.satelliteCount) {
        if (!status.usedInFix(i)) continue
        used++
        cn0Sum += status.getCn0DbHz(i)
        if (Build.VERSION.SDK_INT >= 26 && status.hasCarrierFrequencyHz(i)) {
          anyFreq = true
          val f = status.getCarrierFrequencyHz(i)
          if (f in 1.164e9..1.189e9) dual = true // L5 / E5a / B2a
        }
      }
      val t = nowSec()
      val cn0 = if (used > 0) cn0Sum / used else 0.0
      val dualOrNull: Boolean? = if (anyFreq) dual else null
      writeLine(
        JSONObject().apply {
          put("k", "stat"); put("t", t); put("sats", status.satelliteCount); put("used", used)
          put("cn0", cn0); put("dual", dualOrNull ?: JSONObject.NULL)
        }.toString()
      )
      sendEvent(
        "onGnssStatus",
        mapOf("t" to t, "satellites" to status.satelliteCount, "usedInFix" to used, "meanCn0" to cn0, "dualFrequency" to dualOrNull)
      )
    }
  }

  // ---- raw GNSS (logged only; used for future precision work) ---------------

  @SuppressLint("MissingPermission")
  private fun startRawGnss(h: Handler) {
    val lm = locationManager ?: return
    try {
      if (Build.VERSION.SDK_INT >= 31) {
        val req = GnssMeasurementRequest.Builder().setFullTracking(true).build()
        val exec = Executor { r -> h.post(r) }
        lm.registerGnssMeasurementsCallback(req, exec, measurementsCallback)
      } else {
        lm.registerGnssMeasurementsCallback(measurementsCallback, h)
      }
    } catch (_: Throwable) {
      // Not supported on this phone; fine.
    }
  }

  private val measurementsCallback = object : GnssMeasurementsEvent.Callback() {
    override fun onGnssMeasurementsReceived(event: GnssMeasurementsEvent) {
      if (log == null) return
      val c = event.clock
      val t = nowSec()
      val clock = JSONObject().apply {
        put("timeNanos", c.timeNanos)
        if (c.hasFullBiasNanos()) put("fullBiasNanos", c.fullBiasNanos)
        if (c.hasBiasNanos()) put("biasNanos", c.biasNanos)
        if (c.hasDriftNanosPerSecond()) put("driftNanosPerSecond", c.driftNanosPerSecond)
        put("hwClockDiscontinuityCount", c.hardwareClockDiscontinuityCount)
        if (Build.VERSION.SDK_INT >= 29 && c.hasElapsedRealtimeNanos()) put("elapsedRealtimeNanos", c.elapsedRealtimeNanos)
      }
      val arr = JSONArray()
      for (m in event.measurements) {
        arr.put(JSONObject().apply {
          put("svid", m.svid)
          put("constellation", m.constellationType)
          put("timeOffsetNanos", m.timeOffsetNanos)
          put("state", m.state)
          put("receivedSvTimeNanos", m.receivedSvTimeNanos)
          put("receivedSvTimeUncertaintyNanos", m.receivedSvTimeUncertaintyNanos)
          put("cn0", m.cn0DbHz)
          put("pseudorangeRate", m.pseudorangeRateMetersPerSecond)
          put("pseudorangeRateUnc", m.pseudorangeRateUncertaintyMetersPerSecond)
          put("adrState", m.accumulatedDeltaRangeState)
          put("adr", m.accumulatedDeltaRangeMeters)
          put("adrUnc", m.accumulatedDeltaRangeUncertaintyMeters)
          if (m.hasCarrierFrequencyHz()) put("carrierHz", m.carrierFrequencyHz.toDouble())
          put("multipath", m.multipathIndicator)
        })
      }
      writeLine(JSONObject().apply { put("k", "gnss"); put("t", t); put("clock", clock); put("m", arr) }.toString())
    }
  }
}
