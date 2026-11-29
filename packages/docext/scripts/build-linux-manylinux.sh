#!/bin/sh
# Build the Linux x64 docext runtime on glibc 2.28 (manylinux_2_28, AlmaLinux 8), so it loads on older
# distributions rather than only on the build host's glibc (the ubuntu-24.04 build needs 2.38). ONNX
# Runtime's own Linux release has the same 2.28 floor. The whole app's Linux floor is then set by impit
# (2.34), so Ubuntu 22.04, Debian 12 and RHEL / Rocky 9 are covered.
#
# Status (2026-11-29): not yet run to completion. The first attempt stopped on curl 7.61 lacking
# --retry-all-errors (setup-deps.mjs now checks for it), the next on a full disk. Wire into
# docext-publish.yml only after a run here builds, passes the smoke test and `objdump -T` shows
# nothing above GLIBC_2.28.
#
# Run in the container on a clean checkout of packages/docext (native/lib and native/build must not
# hold another platform's build). Under Docker on macOS the checkout must be inside the home directory
# (colima only shares that), and the build needs about 6 GB free:
#   docker run --rm --platform linux/amd64 -v "$PWD":/docext -w /docext \
#     quay.io/pypa/manylinux_2_28_x86_64 sh scripts/build-linux-manylinux.sh
# libstdc++ is linked statically: the gcc-toolset-14 compiler emits symbols newer than the system
# libstdc++ of a glibc 2.28 distribution has (GLIBCXX_3.4.29+).
set -eu

NODE_VERSION=v22.22.0

dnf install -y -q vulkan-loader-devel vulkan-headers glslang-devel zlib-devel
# AlmaLinux 8's own nodejs is too old for the build scripts: take the official build (glibc 2.28 too).
curl -fsSL "https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-linux-x64.tar.xz" | tar -xJ -C /opt
export PATH="/opt/node-${NODE_VERSION}-linux-x64/bin:$PATH"
corepack enable

export CFLAGS="${CFLAGS:-} -fPIC"
export CXXFLAGS="${CXXFLAGS:-} -fPIC"
export LDFLAGS="${LDFLAGS:-} -static-libstdc++ -static-libgcc"

# Platform packages for this version may not be published yet: install the build tools only.
npm install --ignore-scripts --omit=optional --package-lock=false
node scripts/setup-deps.mjs
yarn build:native
node scripts/smoke-test.mjs

echo "Highest glibc symbol versions needed (expect GLIBC_2.28 or lower):"
objdump -T native/build/Release/docext.node | grep -o 'GLIBC_[0-9.]*' | sort -V -u | tail -1
