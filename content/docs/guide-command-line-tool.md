---
title: "Guide: a command-line tool"
slug: guide-command-line-tool
order: 2
description: "A zisp script that reads an inventory file named on the command line, totals it, prints a report, and sets its exit code."
toc: true
---
This guide builds `stock-report`, a command that reads an inventory file,
prints each item's quantity and value with totals, and marks items whose
quantity is below a minimum. Its exit code says whether any item is low,
so a shell script or a cron job can act on it.

The program is four files in one directory:

| File | What it holds |
| --- | --- |
| `inventory.csv` | the data |
| `inventory.lisp` | functions that read and report on the data |
| `stock-report.lisp` | the script: arguments, errors, exit codes |

## The data

`inventory.csv` has a header line, then one item per line: a SKU, a
name, a quantity, and the unit cost in cents. Cents keep the arithmetic
in integers.

```
sku,name,quantity,unit_cents
B-1042,Hex bolt M6x20,120,15
N-2210,Hex nut M6,340,4
W-0310,Flat washer M6,85,2
S-7781,Wood screw 4x40,12,9
H-5520,Door hinge 75mm,6,325
```

## Reading the file

The functions go in `inventory.lisp`. Each step adds to the file, and
`--load` with `--eval` tries what it defines.

### Split a line into fields

`split-fields` walks the commas with `position` and trims the spaces
around each field:

```lisp
(defun split-fields (line)
  "The comma-separated fields of LINE, trimmed of spaces."
  (loop for start = 0 then (1+ comma)
        for comma = (position #\, line :start start)
        collect (string-trim " " (subseq line start comma))
        while comma))
```

An empty field comes back as an empty string, including one after a
trailing comma:

```sh
$ zisp -q --batch --load inventory.lisp \
    --eval '(split-fields "B-1042, Hex bolt M6x20 ,120,15")' \
    --eval '(split-fields "one")' \
    --eval '(split-fields "a,,b,")'
("B-1042" "Hex bolt M6x20" "120" "15")
("one")
("a" "" "b" "")
```

### Parse an item, and say which line is bad

A line with the wrong number of fields makes `destructuring-bind` signal
`program-error`, and a quantity that is not a number makes
`parse-integer` signal `parse-error`. Neither says which line of the file
was at fault, so `parse-item` turns both into a `bad-line` condition that
carries the line number and the text:

```lisp
(define-condition bad-line (error)
  ((line-number :initarg :line-number :reader bad-line-number)
   (text :initarg :text :reader bad-line-text))
  (:report (lambda (condition stream)
             (format stream "line ~D does not read as SKU,NAME,QUANTITY,CENTS: ~S"
                     (bad-line-number condition) (bad-line-text condition)))))

(defun parse-item (line line-number)
  (let ((fields (split-fields line)))
    (handler-case
        (destructuring-bind (sku name quantity cents) fields
          (list :sku sku
                :name name
                :quantity (parse-integer quantity)
                :cents (parse-integer cents)))
      (error ()
        (error 'bad-line :line-number line-number :text line)))))
```

An item is a property list. The `:report` function is what `princ`
prints for the condition:

```sh
$ zisp -q --batch --load inventory.lisp \
    --eval '(parse-item "B-1042,Hex bolt M6x20,120,15" 2)' \
    --eval '(handler-case (parse-item "B-1042,Hex bolt,12O,15" 7)
              (bad-line (c) (princ-to-string c)))'
(:SKU "B-1042" :NAME "Hex bolt M6x20" :QUANTITY 120 :CENTS 15)
"line 7 does not read as SKU,NAME,QUANTITY,CENTS: \"B-1042,Hex bolt,12O,15\""
```

The `12O` in the second line has a letter O where a zero belongs.

### Read every item

`read-inventory` opens the file, skips the header, and counts lines from
2 so the numbers match what an editor shows:

```lisp
(defun read-inventory (path)
  "Every item in the file at PATH, skipping its header line."
  (with-open-file (in path)
    (read-line in nil)
    (loop for line = (read-line in nil)
          for line-number from 2
          while line
          unless (string= line "")
            collect (parse-item line line-number))))
```

```sh
$ zisp -q --batch --load inventory.lisp \
    --eval '(length (read-inventory "inventory.csv"))' \
    --eval '(first (read-inventory "inventory.csv"))'
5
(:SKU "B-1042" :NAME "Hex bolt M6x20" :QUANTITY 120 :CENTS 15)
```

## The report

### Totals

`item-value` is an item's quantity times its unit cost, and `dollars`
formats cents with `~2,'0D`, which pads the cents to two digits with a
zero:

```lisp
(defun dollars (cents)
  (format nil "~D.~2,'0D" (floor cents 100) (mod cents 100)))

(defun item-value (item)
  (* (getf item :quantity) (getf item :cents)))
```

```sh
$ zisp -q --batch --load inventory.lisp \
    --eval '(dollars 5388)' \
    --eval '(dollars 7)' \
    --eval '(reduce (function +) (read-inventory "inventory.csv") :key (function item-value))'
"53.88"
"0.07"
5388
```

### Format the table

`print-report` prints one row per item and a total row. `~8A` pads text
on the right to 8 columns, and `~8@A` and `~8D` pad on the left, so the
numbers line up. `~:[~; low~]` prints ` low` when its argument is true
and nothing when it is false:

```lisp
(defun print-report (items minimum)
  (format t "~&~8A ~20A ~8@A ~10@A~%" "SKU" "Name" "Qty" "Value")
  (dolist (item items)
    (format t "~8A ~20A ~8D ~10@A~:[~; low~]~%"
            (getf item :sku) (getf item :name) (getf item :quantity)
            (dollars (item-value item))
            (< (getf item :quantity) minimum)))
  (format t "~8A ~20A ~8D ~10@A~%" "" "Total"
          (reduce #'+ items :key (lambda (item) (getf item :quantity)))
          (dollars (reduce #'+ items :key #'item-value))))
```

With a minimum of 10, the hinges are low. The `NIL` at the end is the
value of `print-report`, which `--eval` prints:

```sh
$ zisp -q --batch --load inventory.lisp \
    --eval '(print-report (read-inventory "inventory.csv") 10)'
SKU      Name                      Qty      Value
B-1042   Hex bolt M6x20            120      18.00
N-2210   Hex nut M6                340      13.60
W-0310   Flat washer M6             85       1.70
S-7781   Wood screw 4x40            12       1.08
H-5520   Door hinge 75mm             6      19.50 low
         Total                     563      53.88
NIL
```

[Format](/docs/format) lists the directives zisp supports.

## The script

### Arguments, handlers and exit codes

`stock-report.lisp` loads `inventory.lisp` from its own directory, reads
`*command-line-arguments*`, and exits with a code from `sysexits.h` for
each kind of failure:

| Code | When |
| --- | --- |
| 0 | the report printed and no item is low |
| 1 | the report printed and an item is low |
| 64 | wrong arguments |
| 65 | a line of the file does not parse |
| 66 | the file cannot be opened |

```lisp
(load (merge-pathnames "inventory.lisp" *load-truename*))

(defun fail (code control &rest arguments)
  (format *error-output* "stock-report: ~?~%" control arguments)
  (quit code))

(defun main (arguments)
  (unless (<= 1 (length arguments) 2)
    (fail 64 "usage: stock-report FILE [MINIMUM]"))
  (let* ((path (first arguments))
         (minimum (handler-case (parse-integer (or (second arguments) "10"))
                    (parse-error ()
                      (fail 64 "MINIMUM must be a whole number, not ~S" (second arguments)))))
         (items (handler-case (read-inventory path)
                  (file-error ()
                    (fail 66 "cannot read ~A" path))
                  (bad-line (condition)
                    (fail 65 "~A: ~A" path condition)))))
    (print-report items minimum)
    (quit (if (some (lambda (item) (< (getf item :quantity) minimum)) items) 1 0))))

(main *command-line-arguments*)
```

`~?` in `fail` takes a format control and its arguments, so each call
reads as one `format`. `quit` ends the process from inside the handler,
and the code given to it is the process's exit code.

### Run it

The first argument is the file and the second the minimum:

```sh
$ zisp stock-report.lisp inventory.csv; echo "exit=$?"
SKU      Name                      Qty      Value
B-1042   Hex bolt M6x20            120      18.00
N-2210   Hex nut M6                340      13.60
W-0310   Flat washer M6             85       1.70
S-7781   Wood screw 4x40            12       1.08
H-5520   Door hinge 75mm             6      19.50 low
         Total                     563      53.88
exit=1
$ zisp stock-report.lisp inventory.csv 5; echo "exit=$?"
SKU      Name                      Qty      Value
B-1042   Hex bolt M6x20            120      18.00
N-2210   Hex nut M6                340      13.60
W-0310   Flat washer M6             85       1.70
S-7781   Wood screw 4x40            12       1.08
H-5520   Door hinge 75mm             6      19.50
         Total                     563      53.88
exit=0
```

### The failures

A file that is not there signals `file-error` from `with-open-file`:

```sh
$ zisp stock-report.lisp stock.csv; echo "exit=$?"
stock-report: cannot read stock.csv
exit=66
```

`damaged.csv` has a letter O in a quantity, and `short.csv` leaves out
the price:

```
sku,name,quantity,unit_cents
B-1042,Hex bolt M6x20,12O,15
```

```
sku,name,quantity,unit_cents
B-1042,Hex bolt M6x20,120
```

```sh
$ zisp stock-report.lisp damaged.csv; echo "exit=$?"
stock-report: damaged.csv: line 2 does not read as SKU,NAME,QUANTITY,CENTS: "B-1042,Hex bolt M6x20,12O,15"
exit=65
$ zisp stock-report.lisp short.csv; echo "exit=$?"
stock-report: short.csv: line 2 does not read as SKU,NAME,QUANTITY,CENTS: "B-1042,Hex bolt M6x20,120"
exit=65
```

Bad arguments:

```sh
$ zisp stock-report.lisp inventory.csv ten; echo "exit=$?"
stock-report: MINIMUM must be a whole number, not "ten"
exit=64
$ zisp stock-report.lisp; echo "exit=$?"
stock-report: usage: stock-report FILE [MINIMUM]
exit=64
```

### Errors no handler takes

Without the handlers, an error reaches the top level and the exit code
is 1. zisp prints the condition's report on standard error, then the
file and line of the top-level form that was running and the calls in
progress, innermost first. `p.lisp` holds `(parse-integer "ten")`:

```sh
$ zisp p.lisp; echo "exit=$?"
zisp: error: "ten" is not an integer in radix 10: it stops at index 0.
zisp: in the form at p.lisp:1
;; Backtrace:
;;   0: (PARSE-INTEGER "ten") at p.lisp:1:1
exit=1
```

The handlers in `main` are what give the user a message and a distinct
code. [Conditions](/docs/conditions) covers `handler-case` and
`define-condition` in zisp.

## A command to run

zisp skips a first line that starts with `#!`, so a script can name zisp
as the program that runs it. Add the line to the top of
`stock-report.lisp`:

```lisp
#!/usr/bin/env zisp
(load (merge-pathnames "inventory.lisp" *load-truename*))
```

Every argument after the script's name is the script's, even one that
starts with `--`. Make the script executable and run it from another
directory:

```sh
$ chmod +x stock-report.lisp
$ cd elsewhere
$ ../stock-report.lisp ../inventory.csv 5; echo "exit=$?"
SKU      Name                      Qty      Value
B-1042   Hex bolt M6x20            120      18.00
N-2210   Hex nut M6                340      13.60
W-0310   Flat washer M6             85       1.70
S-7781   Wood screw 4x40            12       1.08
H-5520   Door hinge 75mm             6      19.50
         Total                     563      53.88
exit=0
$ ../stock-report.lisp ../inventory.csv --verbose; echo "exit=$?"
stock-report: MINIMUM must be a whole number, not "--verbose"
exit=64
```

The exit code drives a shell condition:

```sh
$ ./stock-report.lisp inventory.csv > report.txt && echo ok || echo "low stock: see report.txt"
low stock: see report.txt
```

[Guide: saving an image](/docs/guide-saved-image) shows how to start a
program like this from a saved image instead of loading its sources on
each run.

## inventory.lisp in full

```lisp
(define-condition bad-line (error)
  ((line-number :initarg :line-number :reader bad-line-number)
   (text :initarg :text :reader bad-line-text))
  (:report (lambda (condition stream)
             (format stream "line ~D does not read as SKU,NAME,QUANTITY,CENTS: ~S"
                     (bad-line-number condition) (bad-line-text condition)))))

(defun split-fields (line)
  "The comma-separated fields of LINE, trimmed of spaces."
  (loop for start = 0 then (1+ comma)
        for comma = (position #\, line :start start)
        collect (string-trim " " (subseq line start comma))
        while comma))

(defun parse-item (line line-number)
  (let ((fields (split-fields line)))
    (handler-case
        (destructuring-bind (sku name quantity cents) fields
          (list :sku sku
                :name name
                :quantity (parse-integer quantity)
                :cents (parse-integer cents)))
      (error ()
        (error 'bad-line :line-number line-number :text line)))))

(defun read-inventory (path)
  "Every item in the file at PATH, skipping its header line."
  (with-open-file (in path)
    (read-line in nil)
    (loop for line = (read-line in nil)
          for line-number from 2
          while line
          unless (string= line "")
            collect (parse-item line line-number))))

(defun dollars (cents)
  (format nil "~D.~2,'0D" (floor cents 100) (mod cents 100)))

(defun item-value (item)
  (* (getf item :quantity) (getf item :cents)))

(defun print-report (items minimum)
  (format t "~&~8A ~20A ~8@A ~10@A~%" "SKU" "Name" "Qty" "Value")
  (dolist (item items)
    (format t "~8A ~20A ~8D ~10@A~:[~; low~]~%"
            (getf item :sku) (getf item :name) (getf item :quantity)
            (dollars (item-value item))
            (< (getf item :quantity) minimum)))
  (format t "~8A ~20A ~8D ~10@A~%" "" "Total"
          (reduce #'+ items :key (lambda (item) (getf item :quantity)))
          (dollars (reduce #'+ items :key #'item-value))))
```
