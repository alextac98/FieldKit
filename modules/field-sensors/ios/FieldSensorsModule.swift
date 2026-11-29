import CoreLocation
import CoreMotion
import ExpoModulesCore
import UIKit

struct StartOptions: Record {
  @Field var imuRateHz: Double = 50
  @Field var logPath: String? = nil
  @Field var rawGnss: Bool = true
}

/// Forwards CLLocationManager callbacks to the module (the module itself can't be an NSObject delegate).
final class FieldLocationDelegate: NSObject, CLLocationManagerDelegate {
  weak var module: FieldSensorsModule?

  func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
    for l in locations { module?.handleLocation(l) }
  }

  func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
    if let e = error as? CLError, e.code == .locationUnknown { return }
    module?.emitError("Location error: \(error.localizedDescription)")
  }
}

/// Streams GNSS fixes and device-motion samples, timestamped on the
/// systemUptime clock (the same clock CoreMotion uses), and optionally writes
/// them to a JSON Lines log. iOS does not expose raw GNSS measurements.
public class FieldSensorsModule: Module {
  private var locationManager: CLLocationManager?
  private let locationDelegate = FieldLocationDelegate()
  private let motionManager = CMMotionManager()
  private let motionQueue: OperationQueue = {
    let q = OperationQueue()
    q.name = "FieldSensors.motion"
    q.maxConcurrentOperationCount = 1
    return q
  }()
  private let bufLock = NSLock()
  private var accBuf: [Double] = []
  private var gyroBuf: [Double] = []
  private var flushTimer: DispatchSourceTimer?
  private let logQueue = DispatchQueue(label: "FieldSensors.log")
  private var logHandle: FileHandle?
  private var running = false

  private static let g = 9.80665

  public func definition() -> ModuleDefinition {
    Name("FieldSensors")

    Events("onLocation", "onMotion", "onGnssStatus", "onError")

    Function("isAvailable") { () -> Bool in
      true
    }

    Function("now") { () -> Double in
      ProcessInfo.processInfo.systemUptime
    }

    Function("logEvent") { (json: String) in
      self.writeLine(json)
    }

    AsyncFunction("requestTemporaryFullAccuracyAsync") { (purposeKey: String, promise: Promise) in
      let manager = self.locationManager ?? CLLocationManager()
      if self.locationManager == nil { self.locationManager = manager }
      if manager.accuracyAuthorization == .fullAccuracy {
        promise.resolve("full")
        return
      }
      manager.requestTemporaryFullAccuracyAuthorization(withPurposeKey: purposeKey) { _ in
        promise.resolve(manager.accuracyAuthorization == .fullAccuracy ? "full" : "reduced")
      }
    }.runOnQueue(.main)

    AsyncFunction("startAsync") { (options: StartOptions) in
      self.start(options)
    }.runOnQueue(.main)

    AsyncFunction("stopAsync") {
      self.stop()
    }.runOnQueue(.main)

    OnDestroy {
      DispatchQueue.main.async { self.stop() }
    }
  }

  // MARK: - lifecycle

  private func start(_ options: StartOptions) {
    if running { stop() }
    running = true
    if let path = options.logPath { openLog(path) }
    writeMeta()

    let manager = locationManager ?? CLLocationManager()
    locationManager = manager
    locationDelegate.module = self
    manager.delegate = locationDelegate
    manager.desiredAccuracy = kCLLocationAccuracyBestForNavigation
    manager.distanceFilter = kCLDistanceFilterNone
    manager.activityType = .fitness
    manager.pausesLocationUpdatesAutomatically = false
    manager.startUpdatingLocation()

    if motionManager.isDeviceMotionAvailable {
      motionManager.deviceMotionUpdateInterval = 1.0 / max(5, min(200, options.imuRateHz))
      motionManager.startDeviceMotionUpdates(using: .xArbitraryZVertical, to: motionQueue) { [weak self] motion, _ in
        guard let self = self, let m = motion else { return }
        let a = m.userAcceleration
        let r = m.rotationRate
        let t = m.timestamp
        self.bufLock.lock()
        self.accBuf.append(contentsOf: [t, a.x * Self.g, a.y * Self.g, a.z * Self.g])
        self.gyroBuf.append(contentsOf: [t, r.x, r.y, r.z])
        self.bufLock.unlock()
      }
    } else {
      emitError("Motion sensors unavailable")
    }

    let timer = DispatchSource.makeTimerSource(queue: logQueue)
    timer.schedule(deadline: .now() + 0.2, repeating: 0.2)
    timer.setEventHandler { [weak self] in self?.flushMotion() }
    timer.resume()
    flushTimer = timer
  }

  private func stop() {
    guard running else { return }
    running = false
    locationManager?.stopUpdatingLocation()
    motionManager.stopDeviceMotionUpdates()
    flushTimer?.cancel()
    flushTimer = nil
    logQueue.sync {
      self.flushMotionLocked()
      try? self.logHandle?.synchronize()
      try? self.logHandle?.close()
      self.logHandle = nil
    }
  }

  // MARK: - logging

  private func openLog(_ path: String) {
    let url: URL
    if path.hasPrefix("file://"), let u = URL(string: path) {
      url = u
    } else {
      url = URL(fileURLWithPath: path)
    }
    logQueue.sync {
      do {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        if !FileManager.default.fileExists(atPath: url.path) {
          FileManager.default.createFile(atPath: url.path, contents: nil)
        }
        let h = try FileHandle(forWritingTo: url)
        try h.seekToEnd()
        self.logHandle = h
      } catch {
        self.emitError("Could not open log: \(error.localizedDescription)")
      }
    }
  }

  private func writeLine(_ line: String) {
    logQueue.async {
      guard let h = self.logHandle, let data = (line + "\n").data(using: .utf8) else { return }
      try? h.write(contentsOf: data)
    }
  }

  private func writeJSON(_ obj: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: obj),
          let s = String(data: data, encoding: .utf8) else { return }
    writeLine(s)
  }

  private func writeMeta() {
    var sysinfo = utsname()
    uname(&sysinfo)
    let model = withUnsafePointer(to: &sysinfo.machine) {
      $0.withMemoryRebound(to: CChar.self, capacity: 1) { String(cString: $0) }
    }
    writeJSON([
      "k": "meta",
      "platform": "ios",
      "model": model,
      "os": UIDevice.current.systemVersion,
      "clock": "systemUptime",
      "startedAt": Date().timeIntervalSince1970 * 1000,
    ])
  }

  func emitError(_ message: String) {
    sendEvent("onError", ["message": message])
  }

  // MARK: - motion

  private func flushMotion() {
    flushMotionLocked()
  }

  /// Must run on logQueue.
  private func flushMotionLocked() {
    bufLock.lock()
    let acc = accBuf
    let gyro = gyroBuf
    accBuf.removeAll(keepingCapacity: true)
    gyroBuf.removeAll(keepingCapacity: true)
    bufLock.unlock()
    if acc.isEmpty && gyro.isEmpty { return }
    if logHandle != nil,
       let data = try? JSONSerialization.data(withJSONObject: ["k": "imu", "acc": acc, "gyro": gyro]),
       let s = String(data: data, encoding: .utf8),
       let d = (s + "\n").data(using: .utf8) {
      try? logHandle?.write(contentsOf: d)
    }
    sendEvent("onMotion", ["acc": acc, "gyro": gyro])
  }

  // MARK: - location

  func handleLocation(_ l: CLLocation) {
    // Convert the fix's wall-clock timestamp onto the monotonic uptime clock.
    let t = ProcessInfo.processInfo.systemUptime - Date().timeIntervalSince(l.timestamp)
    let speed: Double? = l.speed >= 0 ? l.speed : nil
    let speedAcc: Double? = l.speedAccuracy >= 0 ? l.speedAccuracy : nil
    let course: Double? = l.course >= 0 ? l.course : nil
    let courseAcc: Double? = l.courseAccuracy >= 0 ? l.courseAccuracy : nil
    let alt: Double? = l.verticalAccuracy >= 0 ? l.altitude : nil
    let hAcc = l.horizontalAccuracy >= 0 ? l.horizontalAccuracy : 50.0
    writeJSON([
      "k": "loc",
      "t": t,
      "lat": l.coordinate.latitude,
      "lon": l.coordinate.longitude,
      "alt": alt ?? NSNull(),
      "hAcc": hAcc,
      "spd": speed ?? NSNull(),
      "spdAcc": speedAcc ?? NSNull(),
      "crs": course ?? NSNull(),
      "crsAcc": courseAcc ?? NSNull(),
    ])
    sendEvent("onLocation", [
      "t": t,
      "lat": l.coordinate.latitude,
      "lon": l.coordinate.longitude,
      "alt": alt,
      "hAcc": hAcc,
      "speed": speed,
      "speedAcc": speedAcc,
      "course": course,
      "courseAcc": courseAcc,
    ])
  }
}
