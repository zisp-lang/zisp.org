---
title: "Embedding zisp"
slug: embedding
order: 27
description: "Starting a zisp session from a Zig program, what a freestanding build leaves out, and supplying memory."
toc: true
---
zisp's build exports its runtime as the module `zisp`. In a project with
a `build.zig.zon`, `zig fetch --save git+https://github.com/zisp-lang/zisp`
adds the dependency, and `build.zig` imports the module:

```zig
const zisp = b.dependency("zisp", .{ .target = target, .optimize = optimize });
exe.root_module.addImport("zisp", zisp.module("zisp"));
```

A Zig program starts a zisp session with `zisp.repl.Repl.init`, which
takes the allocator for everything the session holds, a writer for what
it prints, and an optional `std.Io` for files:

```zig
const repl = try zisp.repl.Repl.init(gpa, &output.writer, null);
defer repl.deinit();
try repl.run("(+ 1 2)");
```

With no `std.Io`, the session has no file system, and the file functions
signal `file-error`.

`run` writes each form's value to the writer, a line apiece. This helper
and test, from `tests/runtime/host_allocator_test.zig`, collect the
output in a `std.Io.Writer.Allocating` and compare it:

```zig
fn evaluate(
    gpa: std.mem.Allocator,
    source: []const u8,
    output: *std.Io.Writer.Allocating,
) !void {
    const repl = try zisp.repl.Repl.init(gpa, &output.writer, null);
    defer repl.deinit();
    try repl.run(source);
}
```

```zig
    try evaluate(host.allocator(), "(+ 1 2) (length (make-list 1000))", &output);

    try testing.expectEqualStrings("3\n1000\n", output.written());
```

A session started with `null` for `std.Io` in a build that has a file
system signals `file-error` from `with-open-file`. In
`tests/builtins/file_system_absent_test.zig`, `evaluate` starts its
session that way:

```zig
test "with-open-file signals undefined-function in a build with no file system" {
    const expected = if (build_options.freestanding)
        ":UNDEFINED-FUNCTION\n"
    else
        ":FILE-ERROR\n";
    try expectEvaluates(
        \\(handler-case (with-open-file (in "notes.txt") (read-line in))
        \\  (undefined-function () :undefined-function)
        \\  (file-error () :file-error))
    , expected);
}
```

## The thread's stack

The interpreter recurses on the stack of the thread that evaluates, once
per Lisp call. When a session first evaluates, it asks the system where
that thread's stack ends, and it signals `storage-condition`, reporting
"Control stack exhausted.", once a call would come within a megabyte of
the end. That megabyte is left for the handlers and the debugger.
Compiled code calls on the VM's own stack and is not limited this way.

How deep interpreted recursion goes is set by the thread's stack. The
`zisp` command evaluates on a thread with a 256 MiB stack, which a Debug
build fills at about 30,000 calls. A program that evaluates on its main
thread gets the system's default, eight megabytes on Linux and macOS,
and starts a thread of its own for more:

```zig
const thread = try std.Thread.spawn(.{ .stack_size = 256 * 1024 * 1024 }, evaluateAll, .{repl});
thread.join();
```

A session keeps to the thread it first evaluated on.

## What a freestanding build leaves out

`-Dfreestanding=true`, and any build for a freestanding target, compiles
none of the file system code. These functions are not defined:

- file streams: `open` and `file-length`. `with-open-file` expands to a
  call to `open`, so it signals `undefined-function`.
- files: `load`, `compile-file`, `probe-file`, `truename`, `file-write-date`,
  `delete-file`, `rename-file`, `ensure-directories-exist`, `directory`,
  `ext:delete-directory` and `ext:save-image`
- pathnames: `pathname`, `make-pathname`, `parse-namestring`,
  `merge-pathnames`, `namestring` and the rest of the pathname functions,
  except `pathnamep`, which returns NIL for every object

Reading `#P"..."` signals an error. String streams, `read-sequence` and
`write-sequence` remain. The foreign function interface is also left out.

The same test file checks each of these in both builds. CI runs it in
the freestanding build with

```sh
ZISP_TEST_FILTER="file system" zig build tests -Dfreestanding=true
```

```zig
test "the file system functions are defined only in a build with a file system" {
    for (file_system_functions) |name| {
        const source = try std.fmt.allocPrint(testing.allocator, "(fboundp '{s})", .{name});
        defer testing.allocator.free(source);
        const written = try evaluate(source);
        defer testing.allocator.free(written);
        const expected = if (build_options.freestanding) "NIL\n" else "T\n";
        testing.expectEqualStrings(expected, written) catch |e| {
            std.debug.print("(fboundp '{s})\n", .{name});
            return e;
        };
    }
}

test "a build with no file system signals an error reading #P" {
    const expected = if (build_options.freestanding) ":ERROR\n" else "T\n";
    try expectEvaluates(
        \\(handler-case (pathnamep (read-from-string "#P\"notes.txt\""))
        \\  (error () :error))
    , expected);
}

test "string streams, read-sequence and pathnamep work with or without a file system" {
    try expectEvaluates(
        \\(let ((text (make-string 3)))
        \\  (read-sequence text (make-string-input-stream "abc"))
        \\  text)
        \\(with-output-to-string (out) (write-sequence "xyz" out))
        \\(close (make-string-output-stream))
        \\(pathnamep "notes.txt")
    , "\"abc\"\n\"xyz\"\nT\nNIL\n");
}
```

## Supplying memory

zisp takes all of its memory from the allocator passed to `Repl.init`.
No part of the runtime, evaluator or reader uses a global allocator.

A host without a Zig allocator, such as a microcontroller with a C heap
or a pool over a static buffer, describes its heap as a
`zisp.HostAllocator`. That is two functions and a context pointer:

```zig
pub const HostAllocator = struct {
    context: ?*anyopaque,
    alloc: *const fn (context: ?*anyopaque, len: usize, alignment: std.mem.Alignment) ?[*]u8,
    free: *const fn (context: ?*anyopaque, memory: []u8, alignment: std.mem.Alignment) void,
};
```

- `alloc` returns `len` bytes aligned to `alignment`, or null when it has none.
- `free` receives memory `alloc` returned, with the same length and alignment.

`HostAllocator.allocator()` turns it into the `std.mem.Allocator` that
`Repl.init` takes. It never resizes in place. When zisp grows a buffer,
it allocates a new one, copies the contents and frees the old one.

`src/runtime/host_allocator.zig` gives the `std.mem.Allocator` a vtable
with no resize or remap:

```zig
    const vtable: std.mem.Allocator.VTable = .{
        .alloc = allocFn,
        .resize = std.mem.Allocator.noResize,
        .remap = std.mem.Allocator.noRemap,
        .free = freeFn,
    };
```

A test grows an `ArrayList` twice through a counting host heap and sees
two allocations and one free:

```zig
    var list: std.ArrayList(u8) = .empty;
    defer list.deinit(gpa);
    try list.appendNTimes(gpa, 'a', 10);
    try list.appendNTimes(gpa, 'b', 1000);

    try testing.expectEqual(@as(usize, 1010), list.items.len);
    try testing.expectEqual('b', list.items[1009]);
    try testing.expectEqual(@as(usize, 2), counting.allocations);
    try testing.expectEqual(@as(usize, 1), counting.frees);
```

```zig
extern fn board_malloc(len: usize) ?[*]u8;
extern fn board_free(ptr: [*]u8) void;

fn boardAlloc(_: ?*anyopaque, len: usize, alignment: std.mem.Alignment) ?[*]u8 {
    if (alignment.toByteUnits() > 8) return null;
    return board_malloc(len);
}

fn boardFree(_: ?*anyopaque, memory: []u8, _: std.mem.Alignment) void {
    board_free(memory.ptr);
}

const board_heap: zisp.HostAllocator = .{
    .context = null,
    .alloc = boardAlloc,
    .free = boardFree,
};

const repl = try zisp.repl.Repl.init(board_heap.allocator(), &output.writer, null);
```

When `alloc` returns null while the session boots, `Repl.init` returns
`error.OutOfMemory` and frees everything it took.

The test for this limits a host heap to each eighth of what a booted
session holds, from none to seven eighths, and expects every session to
fail with nothing left allocated:

```zig
    var eighths: usize = 0;
    while (eighths < 8) : (eighths += 1) {
        var counting: CountingHeap = .{ .limit = held_bytes * eighths / 8 };
        const host = counting.host();
        try testing.expectError(
            error.OutOfMemory,
            evaluate(host.allocator(), "(+ 1 2)", &output),
        );
        try testing.expectEqual(@as(usize, 0), counting.live_bytes);
    }
```
