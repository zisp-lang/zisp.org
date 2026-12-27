---
title: "Guide: saving an image"
slug: guide-saved-image
order: 5
description: "Load an application and its data, save the session with ext:save-image, start from it with --image, measure the startup time, and run it from a shell wrapper."
toc: true
---
This guide builds `reorder`, a command that reads a stock file and says
what to order, from which supplier, and how long delivery takes. The
supplier details come from a catalog of 4,005 parts. Read from source,
the program loads its code and parses the catalog on every run. Saved
as an image, it starts with both already in memory.

The program uses `inventory.lisp` and `inventory.csv` from
[Guide: a command-line tool](/docs/guide-command-line-tool), unchanged.
Everything here is in one directory, `app/`:

| File | What it holds |
| --- | --- |
| `inventory.lisp`, `inventory.csv` | from the command-line tool guide |
| `make-catalog.lisp` | writes `catalog.csv` |
| `reorder.lisp` | the catalog and the reorder report |
| `from-source.lisp`, `from-fasl.lisp` | the program run without an image |
| `build-image.lisp` | compiles the code, reads the catalog, saves `reorder.zimg` |
| `run.lisp` | the entry point when starting from the image |
| `reorder` | the shell wrapper |
| `average-ms` | a timing script |

## The application

### The catalog

`make-catalog.lisp` writes a catalog with the five parts in
`inventory.csv` and 4,000 more:

```lisp
(defparameter *suppliers* #("Fastenal" "Grainger" "McMaster-Carr" "Bossard" "Wurth"))

(with-open-file (out "catalog.csv" :direction :output :if-exists :supersede)
  (write-line "sku,supplier,lead_days,reorder_quantity" out)
  (write-line "B-1042,Bossard,5,500" out)
  (write-line "N-2210,Bossard,5,1000" out)
  (write-line "W-0310,Wurth,3,500" out)
  (write-line "S-7781,Grainger,2,200" out)
  (write-line "H-5520,McMaster-Carr,4,24" out)
  (loop for index from 1 to 4000
        do (format out "P-~5,'0D,~A,~D,~D~%"
                   index (aref *suppliers* (mod index 5))
                   (1+ (mod index 9)) (* 25 (1+ (mod index 12))))))
```

```sh
$ zisp make-catalog.lisp
$ wc -l catalog.csv
    4006 catalog.csv
$ head -3 catalog.csv
sku,supplier,lead_days,reorder_quantity
B-1042,Bossard,5,500
N-2210,Bossard,5,1000
```

### reorder.lisp

`load-catalog` parses the catalog into an `equal` hash table keyed by
SKU, using `split-fields` from `inventory.lisp`. It records the file and
the time it read it in `*catalog-source*`, which the report prints, so
the output shows when the data in memory was read. `main` reads the
stock file named on the command line, lists each item below the
minimum, and exits 1 when there is something to order:

```lisp
(defvar *catalog* (make-hash-table :test #'equal)
  "Supplier, lead time and reorder quantity for each SKU.")

(defvar *catalog-source* nil
  "The catalog file *catalog* was read from, and when.")

(defun load-catalog (path)
  (let ((catalog (make-hash-table :test #'equal)))
    (with-open-file (in path)
      (read-line in nil)
      (loop for line = (read-line in nil)
            while line
            do (destructuring-bind (sku supplier lead-days quantity) (split-fields line)
                 (setf (gethash sku catalog)
                       (list :supplier supplier
                             :lead-days (parse-integer lead-days)
                             :reorder-quantity (parse-integer quantity))))))
    (setf *catalog* catalog
          *catalog-source* (list (namestring path) (get-universal-time)))
    (hash-table-count catalog)))

(defun timestamp (universal-time)
  (multiple-value-bind (second minute hour day month year)
      (decode-universal-time universal-time 0)
    (format nil "~D-~2,'0D-~2,'0D ~2,'0D:~2,'0D:~2,'0D UTC" year month day hour minute second)))

(defun reorder-lines (items minimum)
  "One line for each item below MINIMUM: its SKU, name, supplier, quantity to order,
and lead time."
  (loop for item in items
        for entry = (gethash (getf item :sku) *catalog*)
        when (< (getf item :quantity) minimum)
          collect (list (getf item :sku) (getf item :name)
                        (if entry (getf entry :supplier) "no supplier")
                        (if entry (getf entry :reorder-quantity) 0)
                        (if entry (getf entry :lead-days) 0))))

(defun main (arguments)
  (let* ((path (or (first arguments) "inventory.csv"))
         (minimum (if (second arguments) (parse-integer (second arguments)) 10))
         (lines (handler-case (reorder-lines (read-inventory path) minimum)
                  (file-error ()
                    (format *error-output* "reorder: cannot read ~A~%" path)
                    (quit 66)))))
    (destructuring-bind (source read-at) *catalog-source*
      (format t "~D catalog entries from ~A, read ~A~%"
              (hash-table-count *catalog*) source (timestamp read-at)))
    (if lines
        (dolist (line lines)
          (destructuring-bind (sku name supplier quantity days) line
            (format t "~8A ~20A order ~5D from ~15A ~D days~%"
                    sku name quantity supplier days)))
        (format t "nothing to reorder~%"))
    (quit (if lines 1 0))))
```

### Run it from source

`from-source.lisp` does what every run without an image has to do:

```lisp
(load "inventory.lisp")
(load "reorder.lisp")
(load-catalog "catalog.csv")
(main *command-line-arguments*)
```

```sh
$ zisp from-source.lisp inventory.csv; echo "exit=$?"
4005 catalog entries from catalog.csv, read 2026-12-10 23:42:32 UTC
H-5520   Door hinge 75mm      order    24 from McMaster-Carr   4 days
exit=1
```

## Saving the image

### build-image.lisp

`build-image.lisp` compiles both files to fasls and loads them, so the
image holds compiled code. It then reads the catalog and saves the
session:

```lisp
(load (compile-file "inventory.lisp"))
(load (compile-file "reorder.lisp"))
(load-catalog "catalog.csv")
(ext:save-image "reorder.zimg")
```

`--load` prints nothing, and the image is written next to the sources:

```sh
$ zisp -q --batch --load build-image.lisp
$ ls -lh reorder.zimg
-rw-r--r--@ 1 gd  wheel   2.9M Dec 27 16:09 reorder.zimg
```

The image holds every package and everything reachable from them: the
standard library, the application's functions, and the catalog's hash
table. [Image format](/docs/image-format) describes what goes in and
what does not, such as the contents of open streams.

### Start from it

`run.lisp` is the one form that is not in the image:

```lisp
(main *command-line-arguments*)
```

`--image` starts the session from the image, and the file after it runs
as a script with the rest of the arguments:

```sh
$ zisp --image reorder.zimg run.lisp inventory.csv; echo "exit=$?"
4005 catalog entries from catalog.csv, read 2026-12-10 23:42:32 UTC
H-5520   Door hinge 75mm      order    24 from McMaster-Carr   4 days
exit=1
```

### What the session holds

The catalog, its source and the compiled functions are all there
without loading anything:

```sh
$ zisp -q --image reorder.zimg --batch \
    --eval '*catalog-source*' \
    --eval '(hash-table-count *catalog*)' \
    --eval '(gethash "P-01234" *catalog*)' \
    --eval '(gethash "Q-1" *catalog*)' \
    --eval '(compiled-function-p (function main))'
("catalog.csv" 4005934952)
4005
(:SUPPLIER "Wurth" :LEAD-DAYS 2 :REORDER-QUANTITY 275)
NIL
T
```

The hash table still finds its keys. Loading an image rebuilds each hash
table from its entries, since the objects are made again at new
addresses.

## Startup time

### The timing script

`average-ms` runs a command 20 times with its output discarded and
prints the average wall-clock time of one run. It uses Perl's
`Time::HiRes` module, which the Perl in macOS includes:

```sh
#!/bin/sh
# Run the command given 20 times and print the average wall-clock time.
perl -MTime::HiRes=time -e '
  open my $out, ">&", \*STDOUT;
  open STDOUT, ">", "/dev/null";
  my $start = time;
  for (1 .. 20) { system(@ARGV) == 0 or die "failed: @ARGV\n" }
  printf $out "%6.1f ms  %s\n", (time - $start) * 1000 / 20, "@ARGV";
' "$@"
```

The runs below pass a minimum of 5, so `main` exits 0 and `average-ms`
does not stop at the first run.

### Sources, fasls and the image

`from-fasl.lisp` is `from-source.lisp` loading the compiled files:

```lisp
(load "inventory.zfasl")
(load "reorder.zfasl")
(load-catalog "catalog.csv")
(main *command-line-arguments*)
```

The first line is zisp evaluating one form with no application, for
comparison:

```sh
$ ./average-ms zisp -q --batch --eval '(+ 1 2)'
   6.8 ms  zisp -q --batch --eval (+ 1 2)
$ ./average-ms zisp from-source.lisp inventory.csv 5
  30.8 ms  zisp from-source.lisp inventory.csv 5
$ ./average-ms zisp from-fasl.lisp inventory.csv 5
  19.5 ms  zisp from-fasl.lisp inventory.csv 5
$ ./average-ms zisp --image reorder.zimg run.lisp inventory.csv 5
   9.4 ms  zisp --image reorder.zimg run.lisp inventory.csv 5
$ ./average-ms zisp -q --image reorder.zimg --batch --eval '(+ 1 2)'
   9.3 ms  zisp -q --image reorder.zimg --batch --eval (+ 1 2)
```

| Run | Average |
| --- | --- |
| zisp alone | 6.8 ms |
| the application from source | 30.8 ms |
| the application from fasls | 19.5 ms |
| the application from the image | 9.4 ms |
| the image with no application work | 9.3 ms |

Starting from the image skips loading the application and parsing the
catalog. zisp alone starts from the image the build saved with it, so
the image run takes 2.6 ms more than zisp alone, the time to load what
the application and the catalog add to the image. These
numbers are from the `zisp` binary used for this manual
on macOS on Apple silicon. [Image format](/docs/image-format) has the
times for the ReleaseFast, ReleaseSafe and Debug builds.

## A wrapper script

### reorder

The wrapper finds the image and `run.lisp` next to itself, so it works
from any directory. `--script` makes every argument after `run.lisp` the
script's:

```sh
#!/bin/sh
here=$(dirname "$0")
exec zisp --image "$here/reorder.zimg" --script "$here/run.lisp" "$@"
```

### Run it

From a directory with a stock file of its own:

```sh
$ chmod +x reorder
$ cd ../reports
$ ../app/reorder stock.csv; echo "exit=$?"
4005 catalog entries from catalog.csv, read 2026-12-10 23:42:32 UTC
H-5520   Door hinge 75mm      order    24 from McMaster-Carr   4 days
exit=1
$ ../app/reorder stock.csv 100; echo "exit=$?"
4005 catalog entries from catalog.csv, read 2026-12-10 23:42:32 UTC
W-0310   Flat washer M6       order   500 from Wurth           3 days
S-7781   Wood screw 4x40      order   200 from Grainger        2 days
H-5520   Door hinge 75mm      order    24 from McMaster-Carr   4 days
exit=1
$ ../app/reorder stock.csv 5; echo "exit=$?"
4005 catalog entries from catalog.csv, read 2026-12-10 23:42:32 UTC
nothing to reorder
exit=0
$ ../app/reorder missing.csv; echo "exit=$?"
reorder: cannot read missing.csv
exit=66
```

An image that cannot be read stops zisp before anything runs, with exit
code 1:

```sh
$ zisp --image nothere.zimg --batch --eval 1; echo "exit=$?"
zisp: cannot start from nothere.zimg: FileError
exit=1
```

## Rebuilding the image

The image holds the catalog as it was when the image was saved. A change
to `catalog.csv` reaches the program read from source at once, and the
image only when it is saved again. Here the reorder quantity for the
hinges goes from 24 to 48 (`sed -i ''` is the macOS form):

```sh
$ sed -i '' 's/^H-5520,McMaster-Carr,4,24$/H-5520,McMaster-Carr,4,48/' catalog.csv
$ zisp from-source.lisp inventory.csv
4005 catalog entries from catalog.csv, read 2026-12-10 23:42:45 UTC
H-5520   Door hinge 75mm      order    48 from McMaster-Carr   4 days
$ ./reorder inventory.csv
4005 catalog entries from catalog.csv, read 2026-12-10 23:42:32 UTC
H-5520   Door hinge 75mm      order    24 from McMaster-Carr   4 days
$ zisp -q --batch --load build-image.lisp
$ ./reorder inventory.csv
4005 catalog entries from catalog.csv, read 2026-12-10 23:42:45 UTC
H-5520   Door hinge 75mm      order    48 from McMaster-Carr   4 days
```

The read time in the first line says which catalog the image holds.

The same applies to the code: rebuild the image after changing
`inventory.lisp` or `reorder.lisp`. Rebuild it after rebuilding zisp as
well. An image refers to zisp's built-in functions by name and position,
and a zisp whose built-in functions differ refuses the image, as
[Image format](/docs/image-format) describes.
