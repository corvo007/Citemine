cmake_minimum_required(VERSION 3.15)
cmake_policy(SET CMP0091 NEW)  # MSVC runtime library flags

project(docext LANGUAGES C CXX)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# Dynamic CRT (/MD), as sentry-native and MuPDF are built here
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreadedDLL" CACHE STRING "" FORCE)

# Debug information for native crash reports: Sentry symbolicates their stack frames with the debug files
# the publish workflow uploads (dSYM / split ELF debug file / PDB) before it strips the shipped binary.
if(MSVC)
  add_compile_options(/Zi)
  add_link_options(/DEBUG /OPT:REF /OPT:ICF)
else()
  add_compile_options(-g)
endif()

# ── Native crash reporting: sentry-native with its native backend ──
# Statically linked. sentry-crash, the out-of-process program that walks the crashed process's stacks
# and uploads the event at crash time (no minidump: no memory leaves the machine), is copied beside
# docext.node (below). Pinned to the release archive by hash.
include(FetchContent)
set(SENTRY_BACKEND "native" CACHE STRING "" FORCE)
set(SENTRY_BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
set(SENTRY_BUILD_RUNTIMESTATIC OFF CACHE BOOL "" FORCE)
# sentry-crash uploads with the platform's HTTP transport (WinHTTP, curl). curl is opened at run time
# rather than linked: neither the addon nor sentry-crash needs libcurl to load, and without it only the
# crash upload fails.
set(SENTRY_LINK_CURL "OFF" CACHE STRING "" FORCE)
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
set(ORT_ROOT "${CMAKE_SOURCE_DIR}/lib/onnxruntime" CACHE PATH "ONNX Runtime headers")
set(MUPDF_ROOT "${CMAKE_SOURCE_DIR}/lib/mupdf" CACHE PATH "MuPDF root")

include_directories("${ORT_ROOT}/include")
include_directories("${MUPDF_ROOT}/include")

# ── Source ──
add_library(${PROJECT_NAME} SHARED
  src/addon.cpp
  src/ort_runtime.cpp
  src/model_input.cpp
  src/cpu_info.cpp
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

# sentry-crash (and on Windows sentry-wer.dll, which catches fast-fail crashes) beside the addon, where
# the wrapper looks for it (src/loader.ts resolveCrashHandlerPath).
add_dependencies(${PROJECT_NAME} sentry-crash)
add_custom_command(TARGET ${PROJECT_NAME} POST_BUILD
  COMMAND ${CMAKE_COMMAND} -E copy_if_different $<TARGET_FILE:sentry-crash> $<TARGET_FILE_DIR:${PROJECT_NAME}>)
if(WIN32 AND TARGET sentry-wer)
  add_dependencies(${PROJECT_NAME} sentry-wer)
  add_custom_command(TARGET ${PROJECT_NAME} POST_BUILD
    COMMAND ${CMAKE_COMMAND} -E copy_if_different $<TARGET_FILE:sentry-wer> $<TARGET_FILE_DIR:${PROJECT_NAME}>)
endif()

# The ONNX Runtime library (and on Windows DirectML.dll, dxcompiler.dll) beside the addon too, where
# the wrapper loads it from (src/loader.ts resolveOrtLibraryPath); setup-deps.mjs puts it in lib/.
file(GLOB ORT_LIBRARIES "${ORT_ROOT}/lib/*")
if(NOT ORT_LIBRARIES)
  message(FATAL_ERROR "No ONNX Runtime library in ${ORT_ROOT}/lib: run scripts/setup-deps.mjs")
endif()
add_custom_command(TARGET ${PROJECT_NAME} POST_BUILD
  COMMAND ${CMAKE_COMMAND} -E copy_if_different ${ORT_LIBRARIES} $<TARGET_FILE_DIR:${PROJECT_NAME}>)

# ONNX Runtime is not linked: initOnnxRuntime opens the library shipped beside the addon (ort_runtime.cpp).
if(WIN32)
  target_link_libraries(${PROJECT_NAME} PRIVATE delayimp.lib)
  target_link_libraries(${PROJECT_NAME} PRIVATE
    "${MUPDF_ROOT}/lib/libmupdf.lib"
    "${MUPDF_ROOT}/lib/libthirdparty.lib"
    "${MUPDF_ROOT}/lib/libresources.lib"
  )
elseif(APPLE)
  target_link_libraries(${PROJECT_NAME} PRIVATE
    "${MUPDF_ROOT}/lib/libmupdf.a"
    "${MUPDF_ROOT}/lib/libmupdf-third.a"
  )
else()
  target_link_libraries(${PROJECT_NAME} PRIVATE
    "${MUPDF_ROOT}/lib/libmupdf.a"
    "${MUPDF_ROOT}/lib/libmupdf-third.a"
    pthread dl
  )
endif()
