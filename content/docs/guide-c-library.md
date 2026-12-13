---
title: "Guide: calling a C library"
slug: guide-c-library
order: 3
description: "A zisp program that compresses files with zlib through the FFI: loading the library, strings and buffers, a structure, a qsort callback, and freeing memory."
toc: true
---
This guide builds `pack.lisp`, a script that compresses a file with
zlib and expands it again, calling zlib through zisp's
[foreign function interface](/docs/ffi). Along the way it passes
strings and byte buffers to C, reads a result through an out-parameter,
fills in zlib's `z_stream` structure, sorts with the C library's `qsort`
and a Lisp callback, and frees what it allocates.

The examples ran on macOS, where zlib is part of the system. On another
system, the path given to `load-foreign-library` changes.

The program is four files:

| File | What it holds |
| --- | --- |
| `zlib.lisp` | the zlib bindings and the Lisp functions over them |
| `files.lisp` | reading and writing byte files |
| `sort.lisp` | `qsort` with a Lisp comparator |
| `pack.lisp` | the script |

## Loading the library

### Find it

On macOS, `/usr/lib` has a link named for the zlib version, pointing at
`libz.1.dylib`:

```sh
$ ls -l /usr/lib/libz*
lrwxr-xr-x  1 root  wheel    12B Nov  5 23:22 /usr/lib/libz.1.2.12.dylib -> libz.1.dylib
```

`libz.1.dylib` is not a file on disk. macOS keeps its system libraries in
the dyld shared cache, and `dlopen` finds the name there.

### Load it

The FFI functions are in the `FFI` package. zlib's functions are not in
the process until the library is loaded. `load-foreign-library` returns
the path it was given, and signals an error with `dlopen`'s message when
it cannot load it:

```sh
$ zisp -q --batch \
    --eval '(use-package "FFI")' \
    --eval '(foreign-symbol-pointer "crc32")' \
    --eval '(load-foreign-library "/usr/lib/libz.1.dylib")' \
    --eval '(null (foreign-symbol-pointer "crc32"))' \
    --eval '(handler-case (load-foreign-library "/usr/lib/libzz.dylib")
              (error (c) (princ-to-string c)))'
T
NIL
"/usr/lib/libz.1.dylib"
NIL
"The foreign library /usr/lib/libzz.dylib could not be loaded: dlopen(/usr/lib/libzz.dylib, 0x000A): tried: '/usr/lib/libzz.dylib' (no such file), '/System/Volumes/Preboot/Cryptexes/OS/usr/lib/libzz.dylib' (no such file), '/usr/lib/libzz.dylib' (no such file, not in dyld cache)"
```

`foreign-symbol-pointer` returns NIL for `crc32` before the load and a
pointer after it.

## Functions, strings and buffers

### Declare the functions

`zlib.lisp` starts with the load and four functions. The C prototypes
come from `zlib.h`:

```c
ZEXTERN const char * ZEXPORT zlibVersion OF((void));
ZEXTERN uLong ZEXPORT crc32 OF((uLong crc, const Bytef *buf, uInt len));
ZEXTERN uLong ZEXPORT compressBound OF((uLong sourceLen));
ZEXTERN int ZEXPORT uncompress OF((Bytef *dest,   uLongf *destLen,
                                   const Bytef *source, uLong sourceLen));
```

`uLong` is `:unsigned-long`, `uInt` is `:unsigned-int`, and every pointer
is `:pointer`. `zlibVersion` returns a C string, so its result type is
`:string`, which copies it into a Lisp string. The zlib status codes are
constants:

```lisp
(use-package "FFI")

(load-foreign-library "/usr/lib/libz.1.dylib")

(defconstant +z-ok+ 0)
(defconstant +z-stream-end+ 1)
(defconstant +z-finish+ 4)
(defconstant +z-default-compression+ -1)

(defcfun ("zlibVersion" zlib-version) :string)
(defcfun "crc32" :unsigned-long (crc :unsigned-long) (buffer :pointer) (length :unsigned-int))
(defcfun ("compressBound" compress-bound) :unsigned-long (source-length :unsigned-long))
(defcfun "uncompress" :int
  (dest :pointer) (dest-length :pointer) (source :pointer) (source-length :unsigned-long))
```

A list as the first argument of `defcfun` gives the C name and the Lisp
name. `crc32` has no list, so its Lisp name is `CRC32`.

### Call them with strings

A Lisp string passed as `:pointer` goes to C as a NUL-terminated UTF-8
copy that is freed when the call returns. `123456789` is the check
string for CRC-32, whose CRC is `cbf43926`:

```sh
$ zisp -q --batch --load zlib.lisp \
    --eval '(zlib-version)' \
    --eval '(crc32 0 "123456789" 9)' \
    --eval "(format nil \"~(~8,'0X~)\" *)" \
    --eval '(compress-bound 166)'
"1.2.12"
3421780262
"cbf43926"
179
```

### Copy bytes in and out

A file's contents are bytes, not a string, so two functions copy an
octet vector into C memory and back. `foreign-alloc` with
`:initial-contents` fills the memory in one call. The caller frees what
`bytes-to-foreign` returns:

```lisp
(defun bytes-to-foreign (bytes)
  "A C copy of the octet vector BYTES. Free it with foreign-free."
  (foreign-alloc :unsigned-char :count (max 1 (length bytes)) :initial-contents bytes))

(defun foreign-to-bytes (pointer count)
  "The COUNT bytes at POINTER, as an octet vector."
  (let ((bytes (make-array count :element-type '(unsigned-byte 8))))
    (dotimes (index count bytes)
      (setf (aref bytes index) (mem-aref pointer :unsigned-char index)))))

(defun checksum (bytes)
  (let ((buffer (bytes-to-foreign bytes)))
    (prog1 (crc32 0 buffer (length bytes))
      (foreign-free buffer))))
```

`(max 1 ...)` keeps an empty vector from asking for zero bytes.

```sh
$ zisp -q --batch --load zlib.lisp \
    --eval '(checksum (map (quote (vector (unsigned-byte 8)))
                           (function char-code) "123456789"))' \
    --eval '(foreign-to-bytes (bytes-to-foreign #(1 2 255)) 3)'
3421780262
#(1 2 255)
```

### An out-parameter

`uncompress` takes `destLen` as a pointer to a `uLong`. On the way in it
holds the room in `dest`, and on the way out the bytes written.
`with-foreign-object` allocates the `uLong` and frees it when the body
is left, and `unwind-protect` frees the two buffers even when the call
signals:

```lisp
(defun uncompress-bytes (bytes size)
  "The SIZE bytes that the zlib data in BYTES holds."
  (let ((input (bytes-to-foreign bytes))
        (output (foreign-alloc :unsigned-char :count (max 1 size))))
    (unwind-protect
         (with-foreign-object (output-length :unsigned-long)
           (setf (mem-ref output-length :unsigned-long) size)
           (let ((status (uncompress output output-length input (length bytes))))
             (unless (= status +z-ok+)
               (error "uncompress returned ~D." status)))
           (foreign-to-bytes output (mem-ref output-length :unsigned-long)))
      (foreign-free input)
      (foreign-free output))))
```

## A structure

### Lay out z_stream

`compress` would do the compressing in one call, but zlib's streaming
API shows a structure. The `z_stream` declaration in `zlib.h`:

```c
typedef struct z_stream_s {
    z_const Bytef *next_in;     /* next input byte */
    uInt     avail_in;  /* number of bytes available at next_in */
    uLong    total_in;  /* total number of input bytes read so far */

    Bytef    *next_out; /* next output byte will go here */
    uInt     avail_out; /* remaining free space at next_out */
    uLong    total_out; /* total number of bytes output so far */

    z_const char *msg;  /* last error message, NULL if no error */
    struct internal_state FAR *state; /* not visible by applications */

    alloc_func zalloc;  /* used to allocate the internal state */
    free_func  zfree;   /* used to free the internal state */
    voidpf     opaque;  /* private data object passed to zalloc and zfree */

    int     data_type;  /* best guess about the data type: binary or text
                           for deflate, or the decoding state for inflate */
    uLong   adler;      /* Adler-32 or CRC-32 value of the uncompressed data */
    uLong   reserved;   /* reserved for future use */
} z_stream;
```

`defcstruct` lists the same fields in the same order. The function
pointers `zalloc` and `zfree` are `:pointer`:

```lisp
(defcstruct z-stream
  (next-in :pointer) (avail-in :unsigned-int) (total-in :unsigned-long)
  (next-out :pointer) (avail-out :unsigned-int) (total-out :unsigned-long)
  (msg :pointer) (state :pointer)
  (zalloc :pointer) (zfree :pointer) (opaque :pointer)
  (data-type :int) (adler :unsigned-long) (reserved :unsigned-long))
```

zisp pads `avail_in` and `avail_out` to 8 bytes as C does, so the
structure is 112 bytes:

```sh
$ zisp -q --batch --load zlib.lisp \
    --eval '(foreign-type-size (quote (:struct z-stream)))' \
    --eval '(foreign-slot-offset (quote z-stream) (quote adler))' \
    --eval '(foreign-slot-offset (quote z-stream) (quote msg))'
112
96
48
```

### zlib checks the size

`deflateInit` is a C macro that passes the zlib version and
`sizeof(z_stream)` to `deflateInit_`. A macro cannot be called through
the FFI, so the Lisp side calls `deflateInit_` with the two values
itself. zlib returns `Z_VERSION_ERROR`, -6, when the size does not match
its own. `memset` from the C library zeroes the structure first, since
zlib reads `zalloc`, `zfree` and `opaque` from it:

```lisp
(defcfun "memset" :pointer (destination :pointer) (byte :int) (count :size-t))
(defcfun ("deflateInit_" deflate-init) :int
  (stream :pointer) (level :int) (version :string) (stream-size :int))
(defcfun "deflate" :int (stream :pointer) (flush :int))
(defcfun ("deflateEnd" deflate-end) :int (stream :pointer))
```

A size of 100 is refused:

```sh
$ zisp -q --batch --load zlib.lisp \
    --eval '(with-foreign-object (s (quote (:struct z-stream)))
              (memset s 0 112)
              (deflate-init s -1 (zlib-version) 100))'
-6
```

### Compress through the structure

`compress-bytes` sets the input and output fields, calls `deflate` once
with `Z_FINISH`, and reads `total_out` and `adler` back out of the
structure. `deflateEnd` frees the state zlib allocated, inside the same
`unwind-protect` that frees the buffers:

```lisp
(defun compress-bytes (bytes)
  "BYTES compressed in the zlib format, and their Adler-32 checksum."
  (let ((size (foreign-type-size '(:struct z-stream)))
        (bound (compress-bound (length bytes))))
    (with-foreign-object (stream '(:struct z-stream))
      (memset stream 0 size)
      (let ((status (deflate-init stream +z-default-compression+ (zlib-version) size)))
        (unless (= status +z-ok+)
          (error "deflateInit_ returned ~D." status)))
      (let ((input (bytes-to-foreign bytes))
            (output (foreign-alloc :unsigned-char :count bound)))
        (unwind-protect
             (progn
               (setf (foreign-slot-value stream 'z-stream 'next-in) input
                     (foreign-slot-value stream 'z-stream 'avail-in) (length bytes)
                     (foreign-slot-value stream 'z-stream 'next-out) output
                     (foreign-slot-value stream 'z-stream 'avail-out) bound)
               (let ((status (deflate stream +z-finish+)))
                 (unless (= status +z-stream-end+)
                   (error "deflate returned ~D." status)))
               (values (foreign-to-bytes output
                                         (foreign-slot-value stream 'z-stream 'total-out))
                       (foreign-slot-value stream 'z-stream 'adler)))
          (deflate-end stream)
          (foreign-free input)
          (foreign-free output))))))
```

A round trip through both functions gives the line back. Too small a
size makes `uncompress` return `Z_BUF_ERROR`, -5, and bytes that are not
zlib data give `Z_DATA_ERROR`, -3:

```sh
$ zisp -q --batch --load zlib.lisp \
    --eval '(defparameter *line*
              (map (quote (vector (unsigned-byte 8))) (function char-code)
                   "B-1042,Hex bolt M6x20,120,15"))' \
    --eval '(multiple-value-list (compress-bytes *line*))' \
    --eval '(map (quote string) (function code-char)
                 (uncompress-bytes (compress-bytes *line*) 28))' \
    --eval '(handler-case (uncompress-bytes (compress-bytes *line*) 10)
              (error (c) (princ-to-string c)))' \
    --eval '(handler-case (uncompress-bytes *line* 100) (error (c) (princ-to-string c)))'
*LINE*
(#(120 156 115 210 53 52 48 49 210 241 72 173 80 72 202 207 41 81 240 53 171 48 50 208 49 4 97 83 0 106 164 7 39) 1789134631)
"B-1042,Hex bolt M6x20,120,15"
"uncompress returned -5."
"uncompress returned -3."
```

The output starts with 120 and 156, `78 9c` in hex, the header zlib
writes at the default level.

## Freeing memory

`foreign-alloc` takes memory from the C heap unless
`*foreign-allocator*` names another allocator. `with-allocator` binds
it to a fresh arena for its body, and `allocator-live-bytes` reports
what the arena handed out and did not get back. Run inside one,
`compress-bytes` leaves nothing behind, while a `bytes-to-foreign` with
no `foreign-free` leaves its 28 bytes:

```sh
$ zisp -q --batch --load zlib.lisp \
    --eval '(defparameter *line*
              (map (quote (vector (unsigned-byte 8))) (function char-code)
                   "B-1042,Hex bolt M6x20,120,15"))' \
    --eval '(with-allocator (scratch) (compress-bytes *line*) (allocator-live-bytes scratch))' \
    --eval '(with-allocator (scratch) (bytes-to-foreign *line*) (allocator-live-bytes scratch))'
*LINE*
0
28
```

The arena releases everything when `with-allocator` is left, the 28
bytes included. The state `deflateInit_` allocates comes from zlib's own
`malloc` and does not pass through the arena, so `deflateEnd` is what
frees it. [Foreign function interface](/docs/ffi) covers allocators.

## A callback

`qsort` takes a comparator as a function pointer. `defcallback` makes a
Lisp function C can call, and `(callback name)` is its pointer. Each
argument arrives as a `foreign-pointer` to an element. `sort.lisp`:

```lisp
(use-package "FFI")

(defcfun "qsort" :void (base :pointer) (count :size-t) (size :size-t) (compare :pointer))

(defcallback more-first :int ((a :pointer) (b :pointer))
  (let ((left (mem-ref a :int)) (right (mem-ref b :int)))
    (cond ((> left right) -1) ((< left right) 1) (t 0))))

(defun sort-descending (counts)
  "COUNTS sorted largest first by the C library's qsort."
  (let* ((count (length counts))
         (cells (foreign-alloc :int :count (max 1 count) :initial-contents counts)))
    (unwind-protect
         (progn
           (qsort cells count (foreign-type-size :int) (callback more-first))
           (loop for index below count collect (mem-aref cells :int index)))
      (foreign-free cells))))
```

The quantities from the inventory file, largest first:

```sh
$ zisp -q --batch --load zlib.lisp --load sort.lisp \
    --eval '(sort-descending (list 120 340 85 12 6))' \
    --eval '(sort-descending nil)'
(340 120 85 12 6)
NIL
```

[Callbacks](/docs/ffi-callbacks) says how zisp makes the function
pointer and what a callback cannot do, such as unwind through the C
frames of `qsort`.

## The script

### Byte files

`files.lisp` reads and writes files of `(unsigned-byte 8)`, and stores
the original size in a four-byte header, since `uncompress` needs to know
how much room to give the output:

```lisp
(defun read-file-bytes (path)
  (with-open-file (in path :element-type '(unsigned-byte 8))
    (let ((bytes (make-array (file-length in) :element-type '(unsigned-byte 8))))
      (read-sequence bytes in)
      bytes)))

(defun write-file-bytes (path &rest vectors)
  (with-open-file (out path :direction :output :element-type '(unsigned-byte 8)
                            :if-exists :supersede)
    (dolist (bytes vectors)
      (write-sequence bytes out))))

(defun size-header (size)
  "SIZE as four bytes, most significant first."
  (let ((header (make-array 4 :element-type '(unsigned-byte 8))))
    (dotimes (index 4 header)
      (setf (aref header index) (ldb (byte 8 (* 8 (- 3 index))) size)))))

(defun header-size (bytes)
  (loop for index below 4
        sum (ash (aref bytes index) (* 8 (- 3 index)))))
```

### pack.lisp

`pack FILE` writes `FILE.z`, and `unpack FILE.z` writes the original to
standard output. The `error` calls in `zlib.lisp` signal
`simple-error`, which the script reports with exit code 65:

```lisp
(dolist (file '("zlib.lisp" "files.lisp"))
  (load (merge-pathnames file *load-truename*)))

(defun pack (path)
  (let* ((bytes (read-file-bytes path))
         (packed (compress-bytes bytes))
         (target (concatenate 'string path ".z")))
    (write-file-bytes target (size-header (length bytes)) packed)
    (format t "~A: ~D bytes, crc32 ~(~8,'0X~)~%" path (length bytes) (checksum bytes))
    (format t "~A: ~D bytes, ~,1F% of the original~%"
            target (+ 4 (length packed))
            (* 100 (/ (+ 4 (length packed)) (max 1 (length bytes)))))))

(defun unpack (path)
  (let* ((bytes (read-file-bytes path))
         (plain (uncompress-bytes (subseq bytes 4) (header-size bytes))))
    (write-string (map 'string #'code-char plain))))

(destructuring-bind (&optional command path) *command-line-arguments*
  (handler-case
      (cond ((and (equal command "pack") path) (pack path))
            ((and (equal command "unpack") path) (unpack path))
            (t (format *error-output* "usage: pack.lisp pack|unpack FILE~%")
               (quit 64)))
    (file-error (condition)
      (format *error-output* "cannot read ~A~%" (file-error-pathname condition))
      (quit 66))
    (simple-error (condition)
      (format *error-output* "~A: ~A~%" path condition)
      (quit 65))))
```

### Pack and unpack

`inventory.csv` is the file from
[Guide: a command-line tool](/docs/guide-command-line-tool). At 166
bytes it has little to compress:

```sh
$ zisp pack.lisp pack inventory.csv; echo "exit=$?"
inventory.csv: 166 bytes, crc32 82494e55
inventory.csv.z: 153 bytes, 92.2% of the original
exit=0
$ xxd inventory.csv.z | head -3
00000000: 0000 00a6 789c 1dcc bd0e c220 1885 e19d  ....x...... ....
00000010: abf8 2ee0 2301 0ab6 aec6 982e ba38 7434  ....#........8t4
00000020: 5889 6d5a 20f2 93e2 dd5b 1cce 72de e489  X.mZ ....[..r...
$ zisp pack.lisp unpack inventory.csv.z
sku,name,quantity,unit_cents
B-1042,Hex bolt M6x20,120,15
N-2210,Hex nut M6,340,4
W-0310,Flat washer M6,85,2
S-7781,Wood screw 4x40,12,9
H-5520,Door hinge 75mm,6,325
```

The header is `000000a6`, 166. A stock movement log with 400 similar
lines compresses to 2% of its size:

```sh
$ for i in $(seq 1 400); do \
    echo "2026-12-$(printf %02d $((i % 28 + 1))),B-1042,out,$((i % 7 + 1))"; \
  done > movements.csv
$ head -3 movements.csv
2026-12-02,B-1042,out,2
2026-12-03,B-1042,out,3
2026-12-04,B-1042,out,4
$ zisp pack.lisp pack movements.csv
movements.csv: 9600 bytes, crc32 120936c4
movements.csv.z: 190 bytes, 2.0% of the original
$ zisp pack.lisp unpack movements.csv.z | cmp - movements.csv && echo same
same
```

### Check it against other tools

macOS's `crc32` command computes the same checksum, and Python's `zlib`
module reads the data after the header:

```sh
$ crc32 inventory.csv
82494e55
$ python3 -c '
import zlib
packed = open("inventory.csv.z", "rb").read()
original = open("inventory.csv", "rb").read()
print(zlib.decompress(packed[4:]) == original, hex(zlib.crc32(original)))'
True 0x82494e55
```

### The failures

```sh
$ zisp pack.lisp unpack inventory.csv; echo "exit=$?"
inventory.csv: uncompress returned -3.
exit=65
$ zisp pack.lisp pack stock.csv; echo "exit=$?"
cannot read stock.csv
exit=66
$ zisp pack.lisp; echo "exit=$?"
usage: pack.lisp pack|unpack FILE
exit=64
```

`inventory.csv` has no header, so `unpack` takes its first four bytes,
`sku,`, as the size and hands zlib text that is not zlib data.

## zlib.lisp in full

```lisp
(use-package "FFI")

(load-foreign-library "/usr/lib/libz.1.dylib")

(defconstant +z-ok+ 0)
(defconstant +z-stream-end+ 1)
(defconstant +z-finish+ 4)
(defconstant +z-default-compression+ -1)

(defcfun ("zlibVersion" zlib-version) :string)
(defcfun "crc32" :unsigned-long (crc :unsigned-long) (buffer :pointer) (length :unsigned-int))
(defcfun ("compressBound" compress-bound) :unsigned-long (source-length :unsigned-long))
(defcfun "uncompress" :int
  (dest :pointer) (dest-length :pointer) (source :pointer) (source-length :unsigned-long))

(defun bytes-to-foreign (bytes)
  "A C copy of the octet vector BYTES. Free it with foreign-free."
  (foreign-alloc :unsigned-char :count (max 1 (length bytes)) :initial-contents bytes))

(defun foreign-to-bytes (pointer count)
  "The COUNT bytes at POINTER, as an octet vector."
  (let ((bytes (make-array count :element-type '(unsigned-byte 8))))
    (dotimes (index count bytes)
      (setf (aref bytes index) (mem-aref pointer :unsigned-char index)))))

(defun checksum (bytes)
  (let ((buffer (bytes-to-foreign bytes)))
    (prog1 (crc32 0 buffer (length bytes))
      (foreign-free buffer))))

(defcstruct z-stream
  (next-in :pointer) (avail-in :unsigned-int) (total-in :unsigned-long)
  (next-out :pointer) (avail-out :unsigned-int) (total-out :unsigned-long)
  (msg :pointer) (state :pointer)
  (zalloc :pointer) (zfree :pointer) (opaque :pointer)
  (data-type :int) (adler :unsigned-long) (reserved :unsigned-long))

(defcfun "memset" :pointer (destination :pointer) (byte :int) (count :size-t))
(defcfun ("deflateInit_" deflate-init) :int
  (stream :pointer) (level :int) (version :string) (stream-size :int))
(defcfun "deflate" :int (stream :pointer) (flush :int))
(defcfun ("deflateEnd" deflate-end) :int (stream :pointer))

(defun compress-bytes (bytes)
  "BYTES compressed in the zlib format, and their Adler-32 checksum."
  (let ((size (foreign-type-size '(:struct z-stream)))
        (bound (compress-bound (length bytes))))
    (with-foreign-object (stream '(:struct z-stream))
      (memset stream 0 size)
      (let ((status (deflate-init stream +z-default-compression+ (zlib-version) size)))
        (unless (= status +z-ok+)
          (error "deflateInit_ returned ~D." status)))
      (let ((input (bytes-to-foreign bytes))
            (output (foreign-alloc :unsigned-char :count bound)))
        (unwind-protect
             (progn
               (setf (foreign-slot-value stream 'z-stream 'next-in) input
                     (foreign-slot-value stream 'z-stream 'avail-in) (length bytes)
                     (foreign-slot-value stream 'z-stream 'next-out) output
                     (foreign-slot-value stream 'z-stream 'avail-out) bound)
               (let ((status (deflate stream +z-finish+)))
                 (unless (= status +z-stream-end+)
                   (error "deflate returned ~D." status)))
               (values (foreign-to-bytes output
                                         (foreign-slot-value stream 'z-stream 'total-out))
                       (foreign-slot-value stream 'z-stream 'adler)))
          (deflate-end stream)
          (foreign-free input)
          (foreign-free output))))))

(defun uncompress-bytes (bytes size)
  "The SIZE bytes that the zlib data in BYTES holds."
  (let ((input (bytes-to-foreign bytes))
        (output (foreign-alloc :unsigned-char :count (max 1 size))))
    (unwind-protect
         (with-foreign-object (output-length :unsigned-long)
           (setf (mem-ref output-length :unsigned-long) size)
           (let ((status (uncompress output output-length input (length bytes))))
             (unless (= status +z-ok+)
               (error "uncompress returned ~D." status)))
           (foreign-to-bytes output (mem-ref output-length :unsigned-long)))
      (foreign-free input)
      (foreign-free output))))
```
