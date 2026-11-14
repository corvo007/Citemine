/**
 * scripts/native-copy.mjs — what a release copies of a native package (package.mjs, build-sea.mjs).
 *
 * onnxruntime-node ships the binaries of every platform in one package (about 300 MB); its loader reads
 * bin/napi-v<N>/<platform>/<arch>/ only, so a release keeps the host's directory and drops the rest.
 * On macOS that directory holds the library twice (npm does not keep the symlink): the binding loads
 * libonnxruntime.<major>.dylib, and the fully versioned copy (45 MB) is left out.
 */
const ORT_BINARIES = /[\\/]onnxruntime-node[\\/]bin[\\/]napi-v\d+[\\/]([^\\/]+)(?:[\\/]([^\\/]+))?/;
const ORT_VERSIONED_DYLIB = /[\\/]onnxruntime-node[\\/]bin[\\/].*[\\/]libonnxruntime\.\d+\.\d+\.\d+\.dylib$/;

/** A cpSync filter: false for the onnxruntime-node files this host does not load. */
export function shipsOnHost(source) {
  if (ORT_VERSIONED_DYLIB.test(source)) return false;
  const match = ORT_BINARIES.exec(source);
  if (match == null) return true;
  if (match[1] !== process.platform) return false;
  return match[2] == null || match[2] === process.arch;
}
