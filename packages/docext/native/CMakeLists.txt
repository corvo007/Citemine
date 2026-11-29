cmake_minimum_required(VERSION 3.15)
cmake_policy(SET CMP0091 NEW)  # MSVC runtime library flags

project(docext LANGUAGES C CXX)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# NCNN prebuilt libs use /MD (dynamic CRT) — must match
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreadedDLL" CACHE STRING "" FORCE)

# Debug information for native crash reports: Sentry symbolicates a minidump with the debug files the
# publish workflow uploads (dSYM / split ELF debug file / PDB) before it strips the shipped binary.
if(MSVC)
  add_compile_options(/Zi)
  add_link_options(/DEBUG /OPT:REF /OPT:ICF)
else()
  add_compile_options(-g)
endif()

# ── Native crash reporting: sentry-native with the crashpad backend ──
# Statically linked; crashpad_handler, the out-of-process program that writes and uploads the
# minidump, is copied beside docext.node (below). Pinned to the release archive by hash.
include(FetchContent)
set(SENTRY_BACKEND "crashpad" CACHE STRING "" FORCE)
set(SENTRY_BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(SENTRY_BUILD_RUNTIMESTATIC OFF CACHE BOOL "" FORCE)
# Only crashes are reported, and crashpad_handler uploads those itself: the SDK's own transport (curl)
# would make the addon depend on libcurl for nothing.
set(SENTRY_TRANSPORT "none" CACHE STRING "" FORCE)
set(SENTRY_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(SENTRY_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(SENTRY_ENABLE_INSTALL OFF CACHE BOOL "" FORCE)
FetchContent_Declare(sentry
  URL https://github.com/getsentry/sentry-native/releases/download/0.17.7/sentry-native.zip
  URL_HASH SHA256=abd241373670bcdc35d8ecf8e557dd1555eb38e1e65e3925fdbe36265b9438bf
  DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
FetchContent_MakeAvailable(sentry)

# ── cmake-js integration ──
include_directories(${CMAKE_JS_INC})

# ── node-addon-api ──
execute_process(
  COMMAND node -p "require('node-addon-api').include"
  WORKING_DIRECTORY ${CMAKE_SOURCE_DIR}/..
  OUTPUT_VARIABLE NAPI_INCLUDE_DIR
  OUTPUT_STRIP_TRAILING_WHITESPACE
)
string(REPLACE "\"" "" NAPI_INCLUDE_DIR ${NAPI_INCLUDE_DIR})
include_directories(${NAPI_INCLUDE_DIR})
add_definitions(-DNAPI_VERSION=8 -DNAPI_DISABLE_CPP_EXCEPTIONS)

# ── Third-party libs (all under native/lib/) ──
set(ORT_ROOT "${CMAKE_SOURCE_DIR}/lib/onnxruntime" CACHE PATH "ONNX Runtime root")
set(NCNN_ROOT "${CMAKE_SOURCE_DIR}/lib/ncnn" CACHE PATH "NCNN root")
set(MUPDF_ROOT "${CMAKE_SOURCE_DIR}/lib/mupdf" CACHE PATH "MuPDF root")

include_directories("${ORT_ROOT}/include")
include_directories("${NCNN_ROOT}/include")
include_directories("${MUPDF_ROOT}/include")

# ── Vulkan SDK (cross-platform) ──
if(DEFINED ENV{VULKAN_SDK})
  set(VULKAN_SDK $ENV{VULKAN_SDK})
  if(WIN32)
    include_directories("${VULKAN_SDK}/Include")
  else()
    include_directories("${VULKAN_SDK}/include")
  endif()
endif()

# ── Source ──
add_library(${PROJECT_NAME} SHARED
  src/addon.cpp
  src/layout.cpp
  src/tatr.cpp
  src/image_ops.cpp
  src/mupdf_context.cpp
  src/pdf_page.cpp
  src/glyph_api.cpp
  src/glyph_fingerprint.cpp
  src/glyph_rules.cpp
  src/glyph_repair.cpp
  src/glyph_shape.cpp
  src/glyph_model.cpp
  src/stb_impl.cpp
  src/crash_reporting.cpp
  # Binds the delay-loaded NODE.EXE to the host process, so the addon also loads in a renamed Node
  # such as the SEA (empty outside MSVC). Instead of cmake-js's ${CMAKE_JS_SRC} hook: see the file.
  src/win_delay_load_hook.cpp
)
set_target_properties(${PROJECT_NAME} PROPERTIES
  PREFIX ""
  SUFFIX ".node"
)
if(UNIX AND NOT APPLE)
  # Packaged ONNX Runtime lives beside the addon; prefer it to the build tree.
  set_target_properties(${PROJECT_NAME} PROPERTIES
    BUILD_RPATH "$ORIGIN"
    INSTALL_RPATH "$ORIGIN"
  )
endif()

# Export only the Node-API entry points. Node's executable carries its own C++ library code, built
# without exceptions (its std::regex compiler aborts on a syntax error), and bundled C libraries.
# With every symbol exported, Linux bound the addon's calls to Node's copies, so an invalid pattern
# given to configureGlyphs killed the process instead of throwing. Windows exports only marked symbols.
if(APPLE)
  target_link_options(${PROJECT_NAME} PRIVATE
    "LINKER:-exported_symbol,_napi_register_module_v1"
    "LINKER:-exported_symbol,_node_api_module_get_api_version_v1")
elseif(UNIX)
  target_link_options(${PROJECT_NAME} PRIVATE "LINKER:--version-script=${CMAKE_SOURCE_DIR}/exports.map")
  set_target_properties(${PROJECT_NAME} PROPERTIES LINK_DEPENDS "${CMAKE_SOURCE_DIR}/exports.map")
endif()

# Link libraries — platform-specific
target_link_libraries(${PROJECT_NAME} PRIVATE ${CMAKE_JS_LIB} sentry::sentry)

# crashpad_handler (and on Windows crashpad_wer.dll, which catches fast-fail crashes) beside the addon,
# where the wrapper looks for it (src/loader.ts resolveCrashHandlerPath).
add_custom_command(TARGET ${PROJECT_NAME} POST_BUILD
  COMMAND ${CMAKE_COMMAND} -E copy_if_different $<TARGET_FILE:crashpad_handler> $<TARGET_FILE_DIR:${PROJECT_NAME}>)
if(WIN32 AND TARGET crashpad_wer)
  add_custom_command(TARGET ${PROJECT_NAME} POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_if_different $<TARGET_FILE:crashpad_wer> $<TARGET_FILE_DIR:${PROJECT_NAME}>)
endif()

if(WIN32)
  target_link_options(${PROJECT_NAME} PRIVATE "/DELAYLOAD:onnxruntime.dll")
  target_link_libraries(${PROJECT_NAME} PRIVATE
    "${ORT_ROOT}/lib/onnxruntime.lib"
    delayimp.lib
    "${NCNN_ROOT}/lib/ncnn.lib"
    "${NCNN_ROOT}/lib/glslang.lib"
    "${NCNN_ROOT}/lib/GenericCodeGen.lib"
    "${NCNN_ROOT}/lib/MachineIndependent.lib"
    "${NCNN_ROOT}/lib/OSDependent.lib"
    "${NCNN_ROOT}/lib/SPIRV.lib"
    "${NCNN_ROOT}/lib/glslang-default-resource-limits.lib"
  )
  target_link_libraries(${PROJECT_NAME} PRIVATE
    "${MUPDF_ROOT}/lib/libmupdf.lib"
    "${MUPDF_ROOT}/lib/libthirdparty.lib"
    "${MUPDF_ROOT}/lib/libresources.lib"
  )
elseif(APPLE)
  # macOS: NCNN built from source — link static libs directly
  # (find_package(ncnn) references simplevk.tbd from build tree which gets deleted)
  target_link_libraries(${PROJECT_NAME} PRIVATE
    "${ORT_ROOT}/lib/libonnxruntime.dylib"
    "${NCNN_ROOT}/lib/libncnn.a"
    "${MUPDF_ROOT}/lib/libmupdf.a"
    "${MUPDF_ROOT}/lib/libmupdf-third.a"
    "-framework Accelerate" "-framework Metal" "-framework MetalPerformanceShaders"
  )
  # NCNN Vulkan deps (glslang/SPIRV from source build)
  foreach(LIB_NAME glslang SPIRV GenericCodeGen MachineIndependent OSDependent)
    if(EXISTS "${NCNN_ROOT}/lib/lib${LIB_NAME}.a")
      target_link_libraries(${PROJECT_NAME} PRIVATE "${NCNN_ROOT}/lib/lib${LIB_NAME}.a")
    endif()
  endforeach()
else()
  # Linux: NCNN built from source — use cmake config for transitive deps
  set(ncnn_DIR "${NCNN_ROOT}/lib/cmake/ncnn" CACHE PATH "ncnn cmake config")
  find_package(ncnn REQUIRED)
  target_link_libraries(${PROJECT_NAME} PRIVATE
    "${ORT_ROOT}/lib/libonnxruntime.so"
    ncnn
    "${MUPDF_ROOT}/lib/libmupdf.a"
    "${MUPDF_ROOT}/lib/libmupdf-third.a"
    pthread dl
  )
endif()

# ── Vulkan linking (cross-platform) ──
if(DEFINED VULKAN_SDK)
  if(WIN32)
    target_link_libraries(${PROJECT_NAME} PRIVATE "${VULKAN_SDK}/Lib/vulkan-1.lib")
  elseif(APPLE)
    target_link_libraries(${PROJECT_NAME} PRIVATE "${VULKAN_SDK}/lib/libvulkan.dylib")
  else()
    target_link_libraries(${PROJECT_NAME} PRIVATE "${VULKAN_SDK}/lib/libvulkan.so")
  endif()
endif()
