/**
 * ONNX Runtime builds from 1.31 on (the one inside docext and onnxruntime-node alike) queue usage events with
 * a device id under ~/Library/Application Support/Microsoft/DeveloperTools/.onnxruntime (or the platform's
 * equivalent) and upload them to Microsoft. CiteMine runs models locally and sends nothing about that
 * anywhere, so the runtime's own switch turns it off.
 *
 * Call on the main thread before starting a thread that loads a runtime: a worker's process.env is a copy,
 * and only the main thread's assignment reaches the environment the native library reads.
 */
export function disableOnnxRuntimeTelemetry(): void {
  process.env["ORT_DISABLE_TELEMETRY"] ??= "1";
}
