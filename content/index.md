---
title: zisp
description: "zisp is a Common Lisp implementation written in Zig, targeting the ANSI standard, with a bytecode compiler, a generational collector, CLOS, a C FFI, and WebAssembly builds."
layout: home
---

zisp is a [Common Lisp](https://common-lisp.net/){target=_blank rel=noopener} implementation targeting the [ANSI INCITS 226-1994 standard](https://www.lispworks.com/documentation/HyperSpec/Front/Contents.htm){target=_blank rel=noopener}.
It has a [bytecode compiler](/docs/bytecode), a [generational garbage collector](/docs/gc), [CLOS](/docs/clos), the
[condition system with restarts](/docs/conditions), a [C foreign function interface](/docs/ffi), and [fasl](/docs/fasl-format) and [image files](/docs/image-format).

It runs on [Linux](https://kernel.org/){target=_blank rel=noopener} and [macOS](https://www.apple.com/macos/){target=_blank rel=noopener}, builds for [WebAssembly](/docs/wasm) under [WASI](https://wasi.dev/){target=_blank rel=noopener} and [in the browser](/docs/wasm-interop),
and [embeds in a Zig program](/docs/embedding). [CI](https://github.com/zisp-lang/zisp/actions){target=_blank rel=noopener} runs the [ansi-test suite](/docs/ansi-test) on every commit and
compares each result with [SBCL](https://www.sbcl.org/){target=_blank rel=noopener} and [CLISP](https://clisp.sourceforge.io/){target=_blank rel=noopener}.
