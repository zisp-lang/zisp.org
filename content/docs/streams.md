---
title: "Streams and files"
slug: streams
order: 20
description: "Reading and writing files and strings through streams, binary I/O, composite streams, pathnames, file operations, and UTF-8."
toc: true
---
Every input and output operation in zisp goes through a stream: a file, a
string, the console, or a stream built from other streams. This page
shows each kind with the results zisp gives. The file examples run in an
empty directory, so relative names such as `"inventory.txt"` resolve
against it.

## The standard streams

`*terminal-io*` is the console stream. It reads the process's standard
input and writes its standard output. `*standard-input*`,
`*standard-output*`, `*trace-output*`, `*query-io*` and `*debug-io*` are
synonym streams for `*terminal-io*`, and `*error-output*` writes to
standard error:

```sh
$ zisp -q --batch --eval '(format *error-output* "low stock~%")' >/dev/null
low stock
$ zisp -q --batch --eval '(format *error-output* "low stock~%")' 2>/dev/null
NIL
```

```lisp
(synonym-stream-symbol *standard-output*)   ; => *TERMINAL-IO*
(synonym-stream-symbol *standard-input*)    ; => *TERMINAL-IO*
(eq *standard-output* *error-output*)       ; => NIL
(type-of *standard-output*)                 ; => SYNONYM-STREAM
(input-stream-p *error-output*)             ; => NIL
```

A program run with `zisp FILE`, `--load` or `--eval` reads the process's
standard input through `*standard-input*`:

```sh
$ cat stdin-count.lisp
(let ((count 0))
  (loop for line = (read-line *standard-input* nil)
        while line
        do (incf count))
  (format t "~D lines~%" count))
$ printf 'bolts\nnuts\nwashers\n' | zisp stdin-count.lisp
3 lines
```

When `zisp` runs with no file, the REPL prints a prompt, reads a form from
standard input, evaluates it and prints its value:

```sh
$ printf '(+ 1 2)\n(print :x)\n' | zisp
zisp 0.0.1
* 3
* 
:X :X
* 
```

[Command-line interface](/docs/cli) covers the other modes.

## Opening files

`with-open-file` opens a file, binds a stream to it, and closes the stream
when the body exits, normally or not. The default direction is `:input`
and the default element type is `character`:

```lisp
(with-open-file (out "inventory.txt" :direction :output :if-exists :supersede)
  (write-line "bolts 120" out)
  (write-line "nuts 340" out)
  (write-string "washers 75" out)
  (terpri out))

(with-open-file (in "inventory.txt")
  (loop for line = (read-line in nil)
        while line
        collect line))
; => ("bolts 120" "nuts 340" "washers 75")

(with-open-file (in "inventory.txt")
  (list (stream-element-type in) (input-stream-p in) (output-stream-p in)
        (type-of in) (open-stream-p in)))
; => (CHARACTER T NIL FILE-STREAM T)
```

### :if-exists

`:if-exists` says what happens when an output file is already there:

```lisp
;; :append writes after the existing contents
(with-open-file (out "inventory.txt" :direction :output :if-exists :append)
  (write-line "screws 410" out))

;; :error signals, nil returns nil instead of a stream
(with-open-file (out "inventory.txt" :direction :output :if-exists :error)
  out)
; signals FILE-ERROR
(with-open-file (out "inventory.txt" :direction :output :if-exists nil)
  out)
; => NIL
```

`:rename` moves the old file to the same name with `.bak` added before
opening a new one. `:overwrite` writes over the existing bytes from the
start without truncating:

```lisp
(with-open-file (out "counts.txt" :direction :output :if-exists :supersede)
  (write-line "second run" out))
(with-open-file (out "counts.txt" :direction :output :if-exists :rename)
  (write-line "third run" out))
(with-open-file (in "counts.txt.bak") (read-line in))
; => "second run", NIL

(with-open-file (out "counts.txt" :direction :output :if-exists :overwrite)
  (write-string "T" out))
(with-open-file (in "counts.txt") (read-line in))
; => "Third run", NIL
```

With no `:if-exists`, an existing file signals `file-error`. A pathname
whose version is `:newest` takes `:new-version` instead, which writes a
new file in place of the old one:

```lisp
(with-open-file (out "counts.txt" :direction :output :if-exists :supersede)
  (write-line "first run" out))
(with-open-file (out "counts.txt" :direction :output)
  (write-line "second run" out))
; signals FILE-ERROR: File error on counts.txt.
(with-open-file (out (make-pathname :name "counts" :type "txt" :version :newest)
                     :direction :output)
  (write-line "second run" out))
(with-open-file (in "counts.txt") (read-line in))
; => "second run", NIL
```

### :if-does-not-exist

An input file that is missing signals `file-error`, which carries the
name. `:if-does-not-exist nil` returns `nil` instead:

```lisp
(with-open-file (in "missing.txt") in)
; signals FILE-ERROR
(handler-case (open "missing.txt")
  (file-error (c) (file-error-pathname c)))
; => "missing.txt"
(with-open-file (in "missing.txt" :if-does-not-exist nil) in)
; => NIL
(with-open-file (out "new.txt" :direction :output :if-does-not-exist :error)
  out)
; signals FILE-ERROR
```

Opening for output in a directory that does not exist signals `file-error`
too. `ensure-directories-exist` creates the directories first, and its
second value says whether it created any:

```lisp
(ensure-directories-exist "logs/2026/12/")   ; => "logs/2026/12/", T
(ensure-directories-exist "logs/2026/12/")   ; => "logs/2026/12/", NIL
(with-open-file (out "logs/2026/12/app.log" :direction :output
                                            :if-does-not-exist :create)
  (write-line "started" out))
(with-open-file (out "nope/app.log" :direction :output) out)
; signals FILE-ERROR
```

### :io and :probe

A `:direction :io` stream reads and writes the same file. `:probe` opens
and closes the file, returning a closed stream:

```lisp
(with-open-file (s "io.txt" :direction :io :if-exists :supersede
                            :if-does-not-exist :create)
  (write-line "abc" s)
  (file-position s 0)
  (read-line s))
; => "abc", NIL
```

## Reading characters and lines

`read-line` returns the line without its newline and a second value that
is true when the line ended at end of file instead. At end of file it
signals `end-of-file`, unless the second argument is `nil`, in which case
it returns the third:

```lisp
(with-open-file (in "inventory.txt")
  (multiple-value-list (read-line in)))
; => ("bolts 120" NIL)
(with-open-file (in "inventory.txt")
  (list (read-line in) (read-line in) (read-line in) (read-line in)
        (read-line in nil :done)))
; => ("bolts 120" "nuts 340" "washers 75" "screws 410" :DONE)
(with-open-file (in "inventory.txt")
  (loop (read-line in)))
; signals END-OF-FILE
```

`read-char`, `peek-char` and `unread-char` work one character at a time.
`peek-char` with a character skips up to that character, and with `t`
skips whitespace. One `unread-char` is allowed per `read-char`:

```lisp
(with-open-file (in "inventory.txt")
  (list (read-char in)
        (peek-char nil in)
        (read-char in)
        (progn (unread-char #\o in) (read-char in))))
; => (#\b #\o #\o #\o)
(with-input-from-string (s "abc")
  (list (peek-char t s) (peek-char #\c s) (read-char s)))
; => (#\a #\c #\c)
(with-input-from-string (s "   word")
  (list (peek-char t s) (read-char s)))
; => (#\w #\w)
(with-input-from-string (s "x")
  (read-char s)
  (unread-char #\x s)
  (unread-char #\x s))
; signals CONTROL-ERROR
(with-input-from-string (s "")
  (read-char s nil :none))
; => :NONE
```

`read-sequence` fills a string and returns the index after the last
character it stored. `listen` says whether a character is ready:

```lisp
(with-open-file (out "list.txt" :direction :output :if-exists :supersede)
  (write-sequence "abc" out)
  (write-sequence '(#\x #\y) out))
(with-open-file (in "list.txt")
  (let ((buf (make-string 3)))
    (list (read-sequence buf in) buf (read-sequence buf in) buf)))
; => (3 "xyc" 2 "xyc")
(with-open-file (in "list.txt")
  (list (listen in) (read-line in) (listen in)))
; => (T "abcxy" NIL)
```

## Writing characters and lines

`write-string` and `write-line` take `:start` and `:end`. `terpri` always
writes a newline, and `fresh-line` writes one only when the stream is not
already at the start of a line:

```lisp
(with-output-to-string (s)
  (write-string "temperature" s :end 4))
; => "temp"
(with-output-to-string (s)
  (write-line "header" s :start 0 :end 4))
; => "head
; "
(with-output-to-string (s)
  (terpri s)
  (fresh-line s)
  (write-string "a" s)
  (fresh-line s))
; => "
; a
; "
```

## read and print

`print` writes a newline, the object readably, and a space. `read` reads
it back, so a file of printed forms reads back as the same data:

```lisp
(with-open-file (out "settings.lisp" :direction :output :if-exists :supersede)
  (print '(:port 8080 :hosts ("db1" "db2") :ratio 3/4 :timeout 2.5d0) out)
  (print "second form" out))
(with-open-file (in "settings.lisp")
  (list (read in) (read in) (read in nil :eof)))
; => ((:PORT 8080 :HOSTS ("db1" "db2") :RATIO 3/4 :TIMEOUT 2.5d0) "second form" :EOF)
```

The file holds:

```
(:PORT 8080 :HOSTS ("db1" "db2") :RATIO 3/4 :TIMEOUT 2.5d0) 
"second form" 
```

`prin1` writes readably, `princ` writes for a person, and `pprint` writes
a newline and the object without the trailing space:

```lisp
(with-output-to-string (*standard-output*)
  (print 42) (prin1 "a") (princ "b") (pprint '(a b)))
; => "
; 42 \"a\"b
; (A B)"
(write-to-string '(1 "two" #\3) :escape nil)   ; => "(1 two 3)"
```

`read` signals `end-of-file` on an incomplete form and `reader-error` on
a form that does not parse:

```lisp
(with-input-from-string (s "(1 2") (read s))   ; signals END-OF-FILE
(with-input-from-string (s ")") (read s))      ; signals READER-ERROR
```

[Reader](/docs/reader) and [Printer](/docs/printer) cover the syntax in
both directions.

## Binary files

A stream opened with `:element-type '(unsigned-byte 8)` reads and writes
bytes with `read-byte` and `write-byte`. `read-sequence` fills a byte
vector:

```lisp
(with-open-file (out "readings.bin" :direction :output
                                    :element-type '(unsigned-byte 8)
                                    :if-exists :supersede)
  (dolist (b '(0 1 127 128 255)) (write-byte b out))
  (stream-element-type out))
; => (UNSIGNED-BYTE 8)
(with-open-file (in "readings.bin" :element-type '(unsigned-byte 8))
  (list (file-length in)
        (loop for b = (read-byte in nil) while b collect b)))
; => (5 (0 1 127 128 255))
(with-open-file (in "readings.bin" :element-type '(unsigned-byte 8))
  (let ((buf (make-array 5 :element-type '(unsigned-byte 8))))
    (list (read-sequence buf in) buf)))
; => (5 #(0 1 127 128 255))
```

A byte outside the element type signals `type-error`. A `(signed-byte 8)`
stream writes two's complement, and a 16-bit stream writes two bytes per
element, low byte first:

```lisp
(with-open-file (out "readings.bin" :direction :output
                                    :element-type '(unsigned-byte 8)
                                    :if-exists :supersede)
  (write-byte 256 out))
; signals TYPE-ERROR: 256 is not of type (UNSIGNED-BYTE 8).
(with-open-file (out "readings.bin" :direction :output
                                    :element-type '(signed-byte 8)
                                    :if-exists :supersede)
  (write-byte -1 out))
(with-open-file (in "readings.bin" :element-type '(unsigned-byte 8))
  (read-byte in))
; => 255
(with-open-file (out "words.bin" :direction :output
                                 :element-type '(unsigned-byte 16)
                                 :if-exists :supersede)
  (write-byte 513 out))
(with-open-file (in "words.bin" :element-type '(unsigned-byte 8))
  (list (file-length in) (read-byte in) (read-byte in)))
; => (2 1 2)
```

`read-byte` on a character stream and `read-char` or `read-line` on a
byte stream signal `type-error`:

```lisp
(with-open-file (out "readings.bin" :direction :output
                                    :element-type '(unsigned-byte 8)
                                    :if-exists :supersede)
  (dolist (b '(0 1 127 128 255)) (write-byte b out)))
(with-open-file (in "readings.bin")
  (read-byte in))
; signals TYPE-ERROR: #<FILE-STREAM "/home/dev/readings.bin" {10A4E8688}> is not a binary input stream.
(with-open-file (in "readings.bin" :element-type '(unsigned-byte 8))
  (read-char in))
; signals TYPE-ERROR: #<FILE-STREAM "/home/dev/readings.bin" {10A4E8A90}> is not a character input stream.
```

### file-position and file-length

`file-position` with one argument returns the position in elements, and
with two it moves there. `:start` and `:end` are accepted:

```lisp
(with-open-file (in "readings.bin" :element-type '(unsigned-byte 8))
  (file-position in 3)
  (read-byte in))
; => 128
(with-open-file (in "readings.bin" :element-type '(unsigned-byte 8))
  (file-position in :end)
  (file-position in))
; => 5
(let ((in (make-string-input-stream "abcdef")))
  (read-char in)
  (list (file-position in) (file-position in 4) (read-char in)))
; => (1 T #\e)
```

On a character file, the position and length count bytes, not characters.
See [UTF-8](#utf-8) below.

## String streams

`with-output-to-string` collects output into a string. Given a string
with a fill pointer, it appends to that string instead:

```lisp
(with-output-to-string (s)
  (write-string "bin " s)
  (prin1 42 s)
  (write-char #\. s))
; => "bin 42."
(let ((buf (make-array 0 :element-type 'character
                         :adjustable t :fill-pointer 0)))
  (with-output-to-string (s buf)
    (write-string "appended" s))
  buf)
; => "appended"
```

`with-input-from-string` reads from a string, optionally a range of it:

```lisp
(with-input-from-string (s "12 apples 3.5")
  (list (read s) (read s) (read s) (read s nil :eof)))
; => (12 APPLES 3.5 :EOF)
(with-input-from-string (s "abcdef" :start 2 :end 4)
  (read-line s))
; => "cd", T
```

`make-string-output-stream` and `get-output-stream-string` do the same
without a body. Each call to `get-output-stream-string` returns what was
written since the last one and clears it:

```lisp
(let ((out (make-string-output-stream)))
  (write-string "first" out)
  (list (get-output-stream-string out)
        (progn (write-string "second" out) (get-output-stream-string out))
        (get-output-stream-string out)))
; => ("first" "second" "")
(let ((in (make-string-input-stream "north south")))
  (list (read in) (read-char in) (read in)))
; => (NORTH #\s OUTH)
(type-of (make-string-output-stream))   ; => STRING-STREAM
```

## Composite streams

### Broadcast streams

A broadcast stream sends output to each of its streams. With none, output
goes nowhere:

```lisp
(let ((a (make-string-output-stream))
      (b (make-string-output-stream)))
  (let ((both (make-broadcast-stream a b)))
    (write-string "log line" both))
  (list (get-output-stream-string a) (get-output-stream-string b)))
; => ("log line" "log line")
(write-string "discarded" (make-broadcast-stream))   ; => "discarded"
```

### Two-way streams

A two-way stream reads from one stream and writes to another:

```lisp
(let* ((in (make-string-input-stream "request"))
       (out (make-string-output-stream))
       (io (make-two-way-stream in out)))
  (write-string "reply" io)
  (list (read-line io) (get-output-stream-string out)))
; => ("request" "reply")
```

### Echo streams

An echo stream is a two-way stream that also writes what it reads to the
output stream. `read-char`, `read-line` and `read` all echo, and `read`
echoes the whitespace that ends a token:

```lisp
(let* ((in (make-string-input-stream "copied text"))
       (out (make-string-output-stream))
       (echo (make-echo-stream in out)))
  (list (read-char echo) (read-char echo) (get-output-stream-string out)))
; => (#\c #\o "co")
(let* ((in (make-string-input-stream "copied text"))
       (out (make-string-output-stream))
       (echo (make-echo-stream in out)))
  (list (read-line echo) (get-output-stream-string out)))
; => ("copied text" "copied text")
(let* ((in (make-string-input-stream "copied text"))
       (out (make-string-output-stream))
       (echo (make-echo-stream in out)))
  (list (read echo) (read echo) (get-output-stream-string out)))
; => (COPIED TEXT "copied text")
```

### Concatenated streams

A concatenated stream reads each of its streams in turn, and a line or a
token can span the boundary:

```lisp
(let ((cat (make-concatenated-stream
            (make-string-input-stream "part one, ")
            (make-string-input-stream "part two"))))
  (read-line cat))
; => "part one, part two", T
(let ((cat (make-concatenated-stream
            (make-string-input-stream "10 ")
            (make-string-input-stream "20"))))
  (list (read cat) (read cat)))
; => (10 20)
```

### Synonym streams

A synonym stream forwards to whatever stream its symbol holds at the
moment of the call, so a dynamic binding redirects it:

```lisp
(defvar *log* (make-string-output-stream))
(let ((s (make-synonym-stream '*log*)))
  (write-string "to log" s)
  (list (synonym-stream-symbol s) (get-output-stream-string *log*)))
; => (*LOG* "to log")
(let ((s (make-synonym-stream '*log*))
      (*log* (make-string-output-stream)))
  (write-string "rebound" s)
  (get-output-stream-string *log*))
; => "rebound"
```

Each kind has its own type:

```lisp
(type-of (make-broadcast-stream))                     ; => BROADCAST-STREAM
(type-of (make-concatenated-stream))                  ; => CONCATENATED-STREAM
(type-of (make-synonym-stream '*log*))                ; => SYNONYM-STREAM
(type-of (make-two-way-stream *standard-input* *standard-output*))
; => TWO-WAY-STREAM
```

## Pathnames

`make-pathname` builds a pathname from components, and `namestring` turns
it back into text. A directory is a list starting with `:absolute` or
`:relative`, and `:up` stands for `..`:

```lisp
(make-pathname :name "report" :type "csv")
; => #P"report.csv"
(make-pathname :directory '(:relative "data" "2026") :name "report" :type "csv")
; => #P"data/2026/report.csv"
(namestring (make-pathname :directory '(:absolute "var" "log")
                           :name "app" :type "log"))
; => "/var/log/app.log"
(make-pathname :directory '(:relative :up "shared"))
; => #P"../shared/"
```

Parsing a namestring splits the type at the last dot. A name that starts
with a dot and has no other dot has no type:

```lisp
(let ((p #p"/var/log/app.2026.log"))
  (list (pathname-directory p) (pathname-name p) (pathname-type p)))
; => ((:ABSOLUTE "var" "log") "app.2026" "log")
(pathname-name #p"archive.tar.gz")   ; => "archive.tar"
(pathname-type #p"archive.tar.gz")   ; => "gz"
(pathname-name #p".bashrc")          ; => ".bashrc"
(pathname-type #p".bashrc")          ; => NIL
(pathname-directory #p"/var/*/x")    ; => (:ABSOLUTE "var" :WILD)
(pathname-directory #p"/var/**/x")   ; => (:ABSOLUTE "var" :WILD-INFERIORS)
```

`merge-pathnames` fills the missing components of a pathname from a
default. Passing a pathname as `:defaults` to `make-pathname` does the
same for one component:

```lisp
(merge-pathnames "report.csv" "/var/data/")
; => #P"/var/data/report.csv"
(merge-pathnames "report" #p"/var/data/old.csv")
; => #P"/var/data/report.csv"
(make-pathname :type "bak" :defaults #p"/var/data/report.csv")
; => #P"/var/data/report.bak"
(file-namestring #p"/var/data/report.csv")        ; => "report.csv"
(directory-namestring #p"/var/data/report.csv")   ; => "/var/data/"
(enough-namestring #p"/var/data/report.csv" #p"/var/")
; => "data/report.csv"
```

Wildcards match and translate:

```lisp
(wild-pathname-p #p"*.txt")                         ; => T
(pathname-match-p "report.csv" "*.csv")             ; => T
(translate-pathname "report.csv" "*.csv" "*.bak")   ; => #P"report.bak"
```

The `SYS` logical host names files under the directory above the one
that holds the zisp executable, so for `zig-out/bin/zisp` it is
`zig-out/`:

```lisp
(logical-pathname-translations "SYS")
; => (("SYS:**;*.*.*" "/home/dev/zisp/zig-out/**/*.*"))
(translate-logical-pathname "SYS:BIN;ZISP")
; => #P"/home/dev/zisp/zig-out/bin/zisp"
```

## File operations

`probe-file` returns the absolute name of a file that exists and `nil`
otherwise. A directory named without its trailing slash comes back with
one. `truename` resolves `..`:

```lisp
(enough-namestring (probe-file "logs/2026"))   ; => "logs/2026/"
(probe-file "missing.txt")                     ; => NIL
(enough-namestring (truename "logs/2026/../2026/12/app.log"))
; => "logs/2026/12/app.log"
```

`directory` lists the files matching a pattern, with `**` matching any
depth of directories:

```lisp
(mapcar #'enough-namestring (directory "logs/**/*.log"))
; => ("logs/2026/12/app.log")
(mapcar #'enough-namestring (directory "logs/*/"))
; => ("logs/2026/")
```

`rename-file` returns the new name, the old truename and the new
truename. A new name with missing components takes them from the old one.
`delete-file` returns `t`, and both signal `file-error` for a file that
is not there:

```lisp
(mapcar #'file-namestring
        (multiple-value-list (rename-file "list.txt" "letters.txt")))
; => ("letters.txt" "list.txt" "letters.txt")
(file-namestring (rename-file "letters.txt" (make-pathname :type "bak")))
; => "letters.bak"
(delete-file "letters.bak")   ; => T
(delete-file "letters.bak")   ; signals FILE-ERROR
(handler-case (delete-file "nothing.txt")
  (file-error (c) (file-error-pathname c)))
; => "nothing.txt"
```

`file-write-date` returns a universal time. `file-author` returns `nil`:

```lisp
(integerp (file-write-date "inventory.txt"))   ; => T
(file-author "inventory.txt")                  ; => NIL
```

`close` with `:abort t` leaves the file system as it was before the
stream opened. A file the stream made is removed, even after
`finish-output` wrote to it. A file it renamed with `:rename` or
`:rename-and-delete` is moved back, and a file it would supersede keeps
its contents:

```lisp
(let ((out (open "x.tmp" :direction :output)))
  (write-string "partial" out)
  (finish-output out)
  (close out :abort t))
; => T
(probe-file "x.tmp")   ; => NIL
```

`with-open-file` closes with `:abort t` when its body exits other than
by returning, so an error partway through writing a new file leaves no
file:

```lisp
(handler-case (with-open-file (out "y.tmp" :direction :output)
                (write-string "partial" out)
                (error "stopped"))
  (error () nil))
(probe-file "y.tmp")   ; => NIL
```

## UTF-8

Character streams encode and decode UTF-8 by default. A character is one
element of a string whatever its encoded length, while `file-length` and
`file-string-length` count bytes:

```lisp
(with-open-file (out "utf8.txt" :direction :output :if-exists :supersede)
  (write-line "café 25°C" out))
(with-open-file (in "utf8.txt" :element-type '(unsigned-byte 8))
  (loop for b = (read-byte in nil) while b collect b))
; => (99 97 102 195 169 32 50 53 194 176 67 10)
(with-open-file (in "utf8.txt")
  (let ((line (read-line in)))
    (list line (length line) (char-code (char line 3)) (file-length in))))
; => ("café 25°C" 9 233 12)
(with-open-file (s "utf8.txt") (stream-external-format s))   ; => :UTF-8
(with-open-file (s "utf8.txt") (file-string-length s "é"))   ; => 2
(length (string (code-char #x1F600)))                        ; => 1
```

`:external-format :latin-1` writes one byte per character. Reading the
UTF-8 file as Latin-1 shows each byte as its own character:

```lisp
(with-open-file (out "latin.txt" :direction :output :if-exists :supersede
                                 :external-format :latin-1)
  (write-line "naïve" out))
(with-open-file (in "latin.txt" :element-type '(unsigned-byte 8))
  (loop for b = (read-byte in nil) while b collect b))
; => (110 97 239 118 101 10)
(with-open-file (in "utf8.txt" :external-format :latin-1)
  (read-line in))
; => "cafÃ© 25Â°C", NIL
```

A byte that does not start a UTF-8 character signals
`ext:decoding-error`, a `stream-error` whose stream is the one being
read. The read position moves past the byte, so reading can go on after
it. Reading the same bytes as Latin-1 gives one character per byte:

```lisp
(with-open-file (out "bad.txt" :direction :output
                               :element-type '(unsigned-byte 8)
                               :if-exists :supersede)
  (dolist (b '(104 105 255 10)) (write-byte b out)))
(with-open-file (in "bad.txt") (read-line in))
; signals DECODING-ERROR: Byte 255 at position 2 of #<FILE-STREAM "/home/dev/bad.txt" {10A4E8C98}> does not start a UTF-8 character.
(with-open-file (in "bad.txt" :external-format :latin-1) (read-line in))
; => "hiÿ", NIL
```

An unknown external format signals a type error:

```lisp
(with-open-file (out "x.txt" :direction :output :external-format :ebcdic
                             :if-exists :supersede)
  out)
; signals TYPE-ERROR
```

`load` and `compile-file` take the same `:external-format` values and
read the source file in that format:

```lisp
(with-open-file (out "latin.lisp" :direction :output :if-exists :supersede
                                  :external-format :latin-1)
  (write-line "(defparameter *greeting* \"café\")" out))
(load "latin.lisp" :external-format :latin-1)                  ; => T
(char-code (char *greeting* 3))                                ; => 233
(load (compile-file "latin.lisp" :external-format :latin-1))   ; => T
```
