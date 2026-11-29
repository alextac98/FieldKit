// Re-export the native module. On web, it will be resolved to FieldSensorsModule.web.ts
// and on native platforms to FieldSensorsModule.ts
export { default } from './src/FieldSensorsModule';
export * from './src/FieldSensors.types';
