---
title: "Compiler IR"
slug: codegen-ir
order: 34
description: "The compiler's intermediate representation, its ops, and how it lowers to bytecode and native code."
toc: true
---
The compiler turns a function into an intermediate representation, the
IR, before it makes code. The bytecode emitter and the native backend
both start from it. This document defines the IR: its values and their
representations, its control flow, every op, how each op lowers to the
bytecode in [Bytecode](/docs/bytecode), and one function followed from source
to aarch64 and x86_64 code.

The passes, in order:

1. `convert.zig` macroexpands the form and builds the tree of nodes.
2. `infer.zig` gives each node a type.
3. Building, in `ir_build.zig`, turns the typed tree of one function
   into IR.
4. Representation selection decides where a value is kept unboxed.
5. Either lowering to bytecode, in `emit.zig`, or the native backend for
   x86_64 or aarch64. A function the native backend cannot compile yet is lowered
   to bytecode.

The `disassemble` listings on this page, other than the one under
[Native code](#native-code), are bytecode alone, from functions compiled
with `ext:*native-code*` bound to NIL. With it true, the default, a
function the native backend handles also gets machine code, and
`disassemble` lists that after the bytecode.

## Functions, blocks and values

An IR function belongs to one `Lambda` of the tree. It has:

- its parameters and its frame slots, numbered as the bytecode numbers
  them: slot i is parameter i while i is below the number of positional
  parameters, and another local past that;
- its constants, which become the code object's pool;
- the IR functions of the lambdas inside it, each of which becomes a
  constant that `make_closure` copies;
- its basic blocks, the first of which is the entry.

A basic block is a list of phi nodes, then a list of instructions, then
one terminator. Control enters a block only at its top and leaves only
through its terminator, or through the raise edge described under
"Raising and handlers".

An instruction defines at most one value. A value is defined once and
never assigned, and every use of it is dominated by its definition. A
value has a representation, which says what bits it is, and a type,
which says what Lisp objects it can stand for.

This document writes the IR as text:

    B3:
      %7 = fix_add %3, %4          : val fixnum
      %8 = fix_inc %4              : val fixnum
      jump B1

`%n` is a value, `Bn` a block, a bare number an immediate operand, `k`
a constant, `i` a frame slot and `c` a closed-over value of the
function.

## Value representation

| Representation | Bits | Holds |
| --- | --- | --- |
| `val` | a tagged word, as [Value tagging](/docs/tagging) lays it out | any Lisp object |
| `sf` | a tagged word, the same as the `val` | a single-float the compiler knows is one |
| `bool` | a condition, true or false | the result of a test that has not been made into T or NIL |
| `mv` | the values register | the values a form returned, every one of them |
| `saved` | the values register's contents and count, held in the frame | values put aside while other code runs |
| `spread` | arguments collected in the frame, with their count in a slot | the arguments of a `multiple-value-call` being built |
| `pending` | what an `unwind-protect`'s cleanup forms run with | an exit or failure in flight, or the protected form's saved values |
| none | | an instruction run for its effect |

A fixnum is a `val`. Its tag is 000, so two tagged fixnums add,
subtract and compare as machine words without untagging, and keeping a
fixnum boxed costs nothing. Only multiplication untags one operand. A
double-float, bignum, ratio or complex is a `val` pointing into the
heap.

A single-float is a `val` with its bits in the high 32 and the tag 110
in the low 3, so boxing never allocates. An `sf` value is the same word,
and `box_sf` and `unbox_sf` emit no code. In native code an `sf_` op
shifts each operand right by 32 into a floating-point register, works
there, and shifts the result left by 32 and ors in the tag.

### Types

Every value carries one of the types `infer.zig` uses: `unknown`, a
fixnum range `fixnum[lo,hi]`, `single_float`, or `single_float_array`
for an array declared to hold single-floats. A type is a claim the
compiler relies on, and the representation follows from it.

- Building copies each node's type onto the value it defines.
- A constant's type is its own: `fixnum[n,n]` for a fixnum n,
  `single_float` for a single-float.
- `check_type` and `unbox_sf` give their result the type they check or
  assume.
- A phi for a declared variable has the declared type. A phi for any
  other variable has the join of its incoming values' types when none
  of them comes in along a loop's back edge, and `unknown` otherwise.
  The IR does not iterate to a fixed point, so it finds no type the tree
  pass did not find.
- `bool`, `mv`, `saved`, `spread` and `pending` values have no type.

Building sets the types and no later pass changes them. Representation
selection, lowering and the native backend read them.

### Representation selection

Building emits `sf_` ops where `infer.zig` found every operand to be a
single-float. An operand that is a `val` gets an `unbox_sf` in front of
it, and an `sf` result that flows into an op that takes a `val` gets a
`box_sf` after it. Representation selection then removes checks that
cannot fail and moves the boxing out of loops:

- a call in `multiple` mode whose every reader is an `mv_ref 0` or an
  `mv_primary` becomes a call in `single` mode, and the readers read its
  result;
- an `mv_ref j` or `mv_primary` of a `to_mv` or a `values` is replaced
  by the operand it reads, or by `const NIL` when there is no such
  operand, and the `to_mv` or `values` is removed once nothing reads
  it, so the `multiple-value-bind` that `setf` of `svref` or `aref`
  expands to costs nothing;
- a `check_type` whose operand is a `box_sf` or a constant that already
  has the checked type is removed;
- a `copy` of `box_sf %x`, or of a single-float constant, becomes an
  `sf` copy, followed by one `box_sf` of the copy for the uses that want
  a `val`;
- a phi whose every incoming value is `box_sf %x` is rewritten to a phi
  of the `%x` values, of representation `sf`, followed by one `box_sf`
  of the new phi for the uses that want a `val`;
- `unbox_sf (box_sf %x)` is replaced by `%x`;
- a `box_sf` with no uses is removed.

`tests/disassemble-golden/dot-product.lisp` is the float dot product of
`tests/lisp/unboxing-bench.lisp`. After representation selection its
running sum `SUM` is `sf` for the whole loop, and the one `box_sf` is
before the return. `tests/disassemble-golden/dot-product.ir` holds this
text:

```
B0:
  %0 = param 0 : val unknown  ; A
  %1 = param 1 : val unknown  ; B
  %2 = const_sf 0.0 : sf single_float
  %4 = copy %2 : sf single_float  ; SUM
  %5 = call_global LENGTH, %0, single : val unknown
  %6 = const 0 : val fixnum[0,0]
  %8 = copy %6 : val fixnum[0,0]  ; I
  %9 = copy %5 : val unknown
  jump B1

B1:
  %10 = phi [B0: %4] [B4: %26] : sf single_float  ; SUM
  %11 = phi [B0: %8] [B4: %29] : val fixnum  ; I
  %12 = greater_equal %11, %9 : bool
  branch %12, B2, B3

B2:
  jump B5

B3:
  jump B4

B4:
  %14 = call_global SVREF, %0, %11, single : val unknown
  %15 = check_type SINGLE-FLOAT, %14 : val single_float
  %16 = unbox_sf %15 : sf single_float
  %17 = call_global SVREF, %1, %11, single : val unknown
  %18 = check_type SINGLE-FLOAT, %17 : val single_float
  %19 = unbox_sf %18 : sf single_float
  %20 = sf_mul %16, %19 : sf single_float
  %23 = sf_add %10, %20 : sf single_float
  %26 = copy %23 : sf single_float  ; SUM
  %27 = fix_inc %11 : val unknown
  %28 = check_type FIXNUM, %27 : val fixnum
  %29 = copy %28 : val fixnum  ; I
  jump B1

B5:
  %30 = phi [B2: %10] : sf single_float  ; SUM
  %31 = phi [B2: %11] : val fixnum  ; I
  %35 = box_sf %30 : val single_float
  return %35
```

The bytecode machine has no unboxed values, so lowering to bytecode
leaves out `box_sf`, `unbox_sf` and `box_bool`, and the
`_single_floats` instructions take and give boxed floats. The listing
of the same function as a lambda has `MUL_SINGLE_FLOATS` and
`ADD_SINGLE_FLOATS` at 27 and 28, and no check of `SUM` where it is
stored, since each value stored to it comes from the constant 0.0 or
from `sf_add`:

```lisp
(disassemble '(lambda (a b)
                (declare (simple-vector a b))
                (let ((sum 0.0))
                  (declare (single-float sum))
                  (dotimes (i (length a) sum)
                    (declare (fixnum i))
                    (setq sum (+ sum (* (the single-float (svref a i))
                                        (the single-float (svref b i)))))))))
```

```listing
Disassembly of an anonymous function
2 required, 0 optional, 3 locals
    0  LOAD_CONST 0  ; constant 0
    1  STORE_LOCAL 2  ; SUM
    2  LOAD_LOCAL 0  ; A
    3  CALL_GLOBAL 1 1 single 0  ; constant 1
    6  LOAD_FIXNUM 0
    7  STORE_LOCAL 3  ; I
    8  STORE_LOCAL 4  ; LIMIT620
    9  LOAD_LOCAL 3  ; I
   10  LOAD_LOCAL 4  ; LIMIT620
   11  GREATER_EQUAL
   12  JUMP_IF_NIL 14
   13  JUMP 35
   14  LOAD_LOCAL 2  ; SUM
   15  LOAD_LOCAL 0  ; A
   16  LOAD_LOCAL 3  ; I
   17  CALL_GLOBAL 2 2 single 1  ; constant 2
   20  CHECK_TYPE 3  ; constant 3
   21  LOAD_LOCAL 1  ; B
   22  LOAD_LOCAL 3  ; I
   23  CALL_GLOBAL 2 2 single 2  ; constant 2
   26  CHECK_TYPE 3  ; constant 3
   27  MUL_SINGLE_FLOATS
   28  ADD_SINGLE_FLOATS
   29  STORE_LOCAL 2  ; SUM
   30  LOAD_LOCAL 3  ; I
   31  INC_FIXNUM
   32  CHECK_TYPE 4  ; constant 4
   33  STORE_LOCAL 3  ; I
   34  JUMP 9
   35  LOAD_LOCAL 2  ; SUM
   36  RETURN
Constants:
    0  0.0
    1  LENGTH
    2  SVREF
    3  SINGLE-FLOAT
    4  FIXNUM
```

Comparisons give a `bool`. A `bool` used as a branch condition is
consumed there. A `bool` used as data goes through `box_bool`, which
gives T or NIL.

### Values and the collector

The collector is precise, never moves an object while a VM run is in
progress, and marks every VM stack slot below the top. An instruction
that can allocate or raise is a safepoint, since raising runs the
`handler-bind` handlers, which can run any Lisp code. At a safepoint:

- every `val` that is live after it is in a VM frame slot below the
  stack top;
- no frame slot below the top holds an `sf` or anything else that is not
  a tagged word. An `sf` value live across a safepoint is boxed into a
  slot and unboxed after.

Bytecode keeps every value on the VM stack or in a slot, so this holds
for it. Native code keeps a value live across a call in a frame slot,
and stores a register value live across a slow path to a slot before
it, as in the example at the end. It loads the value back after, since
the runtime entry may change the register.

## Storage that is not SSA

Some variables stay in frame slots or cells instead of becoming values,
and are read and written with the slot ops:

- a variable a closure captures and something assigns lives in a cell;
- a variable assigned inside a handler region that its binding is not
  inside lives in its frame slot. The handler regions are the bodies of
  `catch`, the protected form of `unwind-protect`, the bodies of
  `ignore-errors` and `handler-case`, and dynamic blocks and tagbodies. A raise can leave the
  region from any raising instruction in it, and the variable's value at
  that point is in its slot, where the landing block reads it;
- a special variable is read and written with the global ops;
- the state slots `save_state` and `save_dynamic` write, the id slot of
  a dynamic `block` or `tagbody`, and the list slot a destructuring
  pattern takes apart.

Every other lexical variable becomes SSA values: its binding and each
`setq` of it is a `copy` of the new value, and a block where two of its
definitions meet starts with a phi for it. The block of a tag starts
with a phi for each variable something assigns, since a `go` from later
in the tagbody can reach it. A captured variable nothing
assigns is a value, copied into the closure by `make_closure`.

## Control flow

### Blocks and phis

A phi `%n = phi [Ba: %x] [Bb: %y]` takes the value from whichever
predecessor control came from. Each predecessor appears in it once.
Phis read their inputs at the end of the predecessor, all at once, so
the order of phis in a block does not matter.

A phi of representation `mv` is allowed when each incoming value is the
last `mv` its predecessor made. It costs nothing: every predecessor
leaves its values in the one values register.

### Terminators

| Terminator | Operands | Successors |
| --- | --- | --- |
| `jump` | | B |
| `branch` | `%c`: `val` (NIL is false) or `bool` | Btrue, Bfalse |
| `branch_unbound` | `%v`: `val` | Bunbound, Bbound |
| `branch_bound` | k: symbol | Bbound, Bunbound |
| `branch_atom` | l: slot | Batom, Bcons |
| `return` | `%v`: `val` | |
| `return_mv` | `%m`: `mv` | |
| `call`, `call_global`, `apply`, `call_spread` in tail mode | as the call | |
| `return_from` | `%id`: `val`, `%m`: `mv` | |
| `go` | `%id`: `val`, tag index | |
| `throw` | `%tag`: `val`, `%m`: `mv` | |
| `end_cleanup` | `%p`: `pending` | B |

`return_from`, `go` and `throw` never fall through: they raise, and the
raise goes to whatever handler takes it. `end_cleanup` raises again what
was in flight, and continues to B when the protected form was left
normally.

### Raising and handlers

An op marked "raises" in the tables below can signal or exit
non-locally. Each block records the innermost handler in effect where
it starts, established by one of the `enter_` ops and given up by
`leave` or `unwind`. A raising op has an edge to the landing block of
that handler, besides its normal successor. When the raise is for this
handler, control goes to its landing block, and when it is not, control
goes to the next handler out, and from the outermost one out of the
function. Building puts the instruction after a raising op in the same
block, so raise edges are not block boundaries.

A landing block starts with one `landing` instruction and has no phis.
Nothing in it uses a value defined inside the region, because building
keeps every variable assigned in the region in a slot. Values defined
before the `enter_` op dominate the landing block and are used
directly. A raise edge carries no value to the landing block other than
what `landing` gives.

| Handler | Landing gives |
| --- | --- |
| `enter_block` | `mv`: the values `return_from` passed |
| `enter_tagbody` | nothing: control lands at the block for the tag `go` named |
| `enter_catch` | `mv`: the values `throw` passed |
| `enter_cleanup` | `pending`: the exit or failure in flight |
| `enter_errors` | `mv`: `(values nil condition)` for `ignore-errors`, the condition for `handler-case` |

## Ops

The tables give each op's operands and result. An operand written `%v:
val` is a value of that representation. "Raises" is yes where the op
can signal, exit non-locally or call Lisp code, which also makes it a
safepoint. An op that allocates and does not raise is a safepoint too,
and the tables say so.

### Constants

| Op | Operands | Result | Raises |
| --- | --- | --- | --- |
| `const` | k: any object | `val` | no |
| `const_sf` | f: binary32 bits | `sf` | no |

### Parameters and arguments

| Op | Operands | Result | Raises |
| --- | --- | --- | --- |
| `param` | p: parameter number | `val`: the argument, or the unbound marker for an optional parameter that was not passed | no |
| `rest_arg` | | `val`: the arguments past the positional ones, as a list | allocates |
| `check_keys` | k: vector of keywords, allow: 0 or 1 | none | yes |
| `key_arg` | k: keyword | `val`: the value passed for it, or the unbound marker | no |

### Destructuring

The list being taken apart is in slot l.

| Op | Operands | Result | Raises |
| --- | --- | --- | --- |
| `pop_list` | l | `val`: the car of slot l, leaving its cdr there | yes, when slot l is not a cons |
| `check_end` | l | none | yes, when slot l is not NIL |
| `list_key` | k: keyword, l | `val`: its value in the property list, or the unbound marker | no |
| `check_list_keys` | k: vector of keywords, l, allow | none | yes |

### Slots, cells and closed-over values

| Op | Operands | Result | Raises |
| --- | --- | --- | --- |
| `copy` | `%v` | as `%v`: a new definition of a variable | no |
| `load_slot` | i | `val` | no |
| `store_slot` | i, `%v: val` | none | no |
| `make_cell` | i | none: slot i now holds a cell with its old value | allocates |
| `load_cell` | i | `val` | no |
| `store_cell` | i, `%v: val` | none | no |
| `load_closed` | c | `val` | no |
| `load_closed_cell` | c | `val` | no |
| `store_closed_cell` | c, `%v: val` | none | no |

### Globals, specials and definitions

| Op | Operands | Result | Raises |
| --- | --- | --- | --- |
| `load_global` | k: symbol | `val` | yes, `unbound-variable` |
| `store_global` | k: symbol, `%v: val` | none | no |
| `load_function` | k: symbol | `val` | yes, `undefined-function` |
| `store_function` | k: symbol, `%v: val` | none | no |
| `proclaim` | k: symbol, constant: 0 or 1 | none | no |
| `bind_special` | k: symbol, `%v: val` | none | allocates |
| `unbind` | n | none | no |
| `save_dynamic` | i | none: slot i gets the dynamic depth | no |
| `restore_dynamic` | i | none | no |
| `save_state` | i | none: slots i and i+1 get the stack and dynamic depths | no |
| `progv_bind` | `%symbols: val`, `%values: val` | none | yes |

### Closures and calls

| Op | Operands | Result | Raises |
| --- | --- | --- | --- |
| `make_closure` | k: IR function, `%v...: val` | `val` | allocates |
| `call` | `%f: val`, `%a...: val`, mode | `val` in single mode, `mv` in multiple mode | yes |
| `call_global` | k: symbol, `%a...: val`, mode | as `call` | yes |
| `apply` | `%f: val`, `%a...: val`, mode | as `call` | yes |
| `spread_start` | | `spread` | no |
| `spread` | `%s: spread`, `%m: mv` | `spread` | no |
| `call_spread` | `%f: val`, `%s: spread`, mode | as `call` | yes |

The mode is single, multiple or tail. A call in tail mode is a
terminator and has no result.

### Multiple values

An `mv` value is the values register, and it is good only until the
next op that writes the register: another op that gives an `mv`, a call,
or a raising op. Building puts each use of an `mv` before that point,
and `save_mv` keeps values longer.

| Op | Operands | Result | Raises |
| --- | --- | --- | --- |
| `to_mv` | `%v: val` | `mv` | no |
| `values` | `%v...: val` | `mv` | no |
| `values_list` | `%l: val` | `mv` | yes, when `%l` is not a proper list |
| `mv_primary` | `%m: mv` | `val`: the first value, or NIL | no |
| `mv_ref` | `%m: mv`, j | `val`: value j, or NIL | no |
| `mv_list` | `%m: mv` | `val` | allocates |
| `save_mv` | `%m: mv` | `saved` | allocates |
| `restore_mv` | `%s: saved` | `mv` | no |
| `errors_ok` | `%m: mv` | `mv`: NIL ahead of the values | no |

### Handlers

| Op | Operands | Result | Raises |
| --- | --- | --- | --- |
| `enter_block` | i: id slot, Bland | none | allocates |
| `enter_tagbody` | i: id slot, Btag... | none | allocates |
| `enter_catch` | `%tag: val`, Bland | none | allocates |
| `enter_cleanup` | Bcleanup | none | no |
| `enter_errors` | kind, Bfail | none | no |
| `leave` | | none | no |
| `unwind` | level, i: state slot | none | no |
| `landing` | | `mv`, `pending` or none, by handler | no |
| `pending_normal` | `%s: saved` | `pending` | no |

Each `enter_` op also carries its level, the number of the function's
handlers in effect where it runs, which building counts.

### Generic primitives

Each works on fixnums, on two single-floats for `add`, `sub` and `mul`,
and calls the standard function for anything else.

| Op | Operands | Result | Raises |
| --- | --- | --- | --- |
| `add`, `sub`, `mul` | `%a: val`, `%b: val` | `val` | yes |
| `inc`, `dec` | `%a: val` | `val` | yes |
| `less`, `greater`, `less_equal`, `greater_equal`, `num_equal` | `%a: val`, `%b: val` | `bool` | yes |
| `eq` | `%a: val`, `%b: val` | `bool` | no |
| `not` | `%a: val` | `bool` | no |
| `cons` | `%a: val`, `%b: val` | `val` | allocates |
| `car`, `cdr` | `%a: val` | `val` | yes, when `%a` is not a list |

### Fixnum primitives

Every operand has a fixnum type. A result outside the fixnums is made
into a bignum by the standard function, so these raise only through
that call, which allocates.

| Op | Operands | Result | Raises |
| --- | --- | --- | --- |
| `fix_add`, `fix_sub`, `fix_mul` | `%a: val`, `%b: val` | `val` | on overflow |
| `fix_inc`, `fix_dec` | `%a: val` | `val` | on overflow |
| `fix_less`, `fix_greater`, `fix_less_equal`, `fix_greater_equal`, `fix_num_equal` | `%a: val`, `%b: val` | `bool` | no |

An op whose result range, from `infer.zig`, lies within the fixnums
cannot overflow, and has no overflow path in native code.

### Single-float primitives

| Op | Operands | Result | Raises |
| --- | --- | --- | --- |
| `sf_add`, `sf_sub`, `sf_mul` | `%a: sf`, `%b: sf` | `sf` | on overflow or underflow, through the standard function |
| `sf_less`, `sf_greater`, `sf_less_equal`, `sf_greater_equal`, `sf_num_equal` | `%a: sf`, `%b: sf` | `bool` | no |

### Conversions and checks

| Op | Operands | Result | Raises |
| --- | --- | --- | --- |
| `box_sf` | `%a: sf` | `val` | no |
| `unbox_sf` | `%a: val`, of type `single_float` | `sf` | no |
| `box_bool` | `%a: bool` | `val`: T or NIL | no |
| `check_type` | `%v: val`, k: type specifier | `val`: `%v`, with the checked type | yes, `type-error` |
| `interpret` | k: form | `mv` | yes |

## Building from the tree

Each node becomes these ops. Where a node is compiled for effect, its
result is not used, and an op with no other effect and no uses is
removed.

| Node | Ops |
| --- | --- |
| `constant` | `const` |
| `local_ref`, `local_set` | the variable's current value and a new one, or the slot ops |
| `global_ref`, `global_set` | `load_global`, `store_global` |
| `function_ref` | `load_function` |
| `call_global`, `call`, `apply` | the call op, in the mode the node's destination gives |
| `primitive` | the generic, fixnum or single-float op, chosen by the operands' types |
| `if_` | `branch` to two blocks that meet in a third, with a phi for each variable assigned in either branch and one for the value |
| `progn` | its forms in order |
| `let` | each binding's value, then `bind_special` for a special one, and `unbind` after the body unless the body returns |
| `lambda` | `make_closure` |
| `local_functions` | `make_closure` for each, through cells for `labels` functions a closure captures |
| `block` | nothing, when it is not dynamic. A dynamic one is `enter_block` and a landing block |
| `return_from` | a jump to the block's end with the value, `unwind` first where the exit crosses state, or the `return_from` terminator for a dynamic exit |
| `tagbody` | a block for each tag, and `enter_tagbody` when it is dynamic |
| `go` | a jump to the tag's block, `unwind` first where needed, or the `go` terminator |
| `catch_`, `throw` | `enter_catch`, `throw` |
| `unwind_protect` | `enter_cleanup`, `save_mv` and `pending_normal` on the normal path, the cleanup block, `end_cleanup` |
| `errors` | `enter_errors`, and `errors_ok` on the normal path for `handler-case` |
| `values`, `values_list`, `mv_list` | the op of that name |
| `mv_call` | `spread_start`, a `spread` per argument form, `call_spread` |
| `mv_prog1` | `save_mv`, the other forms, `restore_mv` |
| `mv_bind` | `mv_ref` for each variable |
| `progv` | `save_dynamic`, `progv_bind`, the body, `restore_dynamic` |
| `destructure` | `store_slot` of the list, then the destructuring ops |
| `interpret` | `interpret` |
| `the_` | `check_type` where it checks, and nothing else |
| `define_function` | `make_closure`, `store_function`, and `call_global` of `%PUT-INLINE-EXPANSION` when it has an expansion |
| `define_variable` | `proclaim`, `branch_bound` for `defvar`, `store_global` |

A `block` or `tagbody` that needs its state recorded gets `save_state`
at its start, where `convert.zig` marks it as needing one, so the slots
are numbered as they are now.

## Lowering to bytecode

### Blocks

Blocks are laid out in the order building made them, which is source
order. A block no path from the entry reaches is left out. A `jump` is
left out when every block laid out between it and its target is empty. A `branch` to two blocks the first
of which comes next is `jump_if_nil` to the other, and otherwise
`jump_if_nil` to the false block and `jump` to the true one.

### Where each value is kept

The bytecode machine keeps values on its operand stack or in frame
slots. Lowering gives each value one place:

- its variable's slot, for a `copy` that defines a lexical variable, a
  phi for one, and the values of `param`, `rest_arg`, `key_arg` and
  `list_key`. Lowering stores it there where it is defined;
- the stack, for every other value. Building from a tree gives each of
  them at most one use, and lowering pushes it where it is defined and
  the op that uses it pops it.

Each operand records the point in its block where the tree reads it,
and lowering loads a value kept in a slot at that point. A `setq` later
in the block cannot change what an earlier read saw, so every value of
one variable can share the variable's slot, and the operands go on the
stack in the order the tree evaluates them.

A store followed at once by a load of the same slot is `dup` and the
store, as `(print (setq x 1))` is:

```lisp
(defun note-count (x)
  (print (setq x 1)))
(disassemble 'note-count)
```

```listing
Disassembly of NOTE-COUNT
1 required, 0 optional, 0 locals
    0  LOAD_FIXNUM 1
    1  DUP
    2  STORE_LOCAL 0  ; X
    3  CALL_GLOBAL 0 1 tail 0  ; constant 0
    6  RETURN_MV
Constants:
    0  PRINT
```

### Phis

A phi for a variable is kept in the variable's slot. Each of its
incoming values is a definition of the same variable, stored there
where it was made, so a predecessor adds no stores before its
terminator.

The value of an `if` or a `block` whose result is used is a phi kept on
the stack: each predecessor leaves its incoming value on top, and the
join block starts with it there. The `pending` phi that starts the
cleanup block of `unwind-protect` is kept on the stack the same way, as
two words. An `mv` phi needs no store.

`value` is assigned in both branches of the `if`, so the block after it
starts with a phi for `value`. Both incoming values are definitions of
`value` and are stored to its slot, 1, where they are made, and the
block at 13 loads it from there. The binding of `value` at 1 is `DUP`
and the store, since the comparison loads it next:

```lisp
(defun clamp-reading (reading)
  (let ((value reading))
    (if (> value 100) (setq value 100) (setq value (+ value 1)))
    value))
(disassemble 'clamp-reading)
(clamp-reading 140)                       ; => 100
(clamp-reading 62)                        ; => 63
```

```listing
Disassembly of CLAMP-READING
1 required, 0 optional, 1 locals
    0  LOAD_LOCAL 0  ; READING
    1  DUP
    2  STORE_LOCAL 1  ; VALUE
    3  LOAD_FIXNUM 100
    4  GREATER
    5  JUMP_IF_NIL 9
    6  LOAD_FIXNUM 100
    7  STORE_LOCAL 1  ; VALUE
    8  JUMP 13
    9  LOAD_LOCAL 1  ; VALUE
   10  LOAD_FIXNUM 1
   11  ADD
   12  STORE_LOCAL 1  ; VALUE
   13  LOAD_LOCAL 1  ; VALUE
   14  RETURN
Constants:
```

### `unwind` and the stack

The stack depth at each point is known from the places above. Where
control goes to a block at a smaller depth without an `unwind`, lowering
adds `drop n`, or `slide n` when the value on top goes along. An
`unwind` keeps the top value when the target block's place for it is
the stack.

In `sum-then-flag`, `a` is on the stack waiting for the `+` when the
`return-from` leaves the block with 0, so `SLIDE 1` drops `a` from under
the 0 before the jump to the block's end at 10:

```lisp
(defun sum-then-flag (a b)
  (list (block done (+ a (if (> b 5) (return-from done 0) b))) :ok))
(disassemble 'sum-then-flag)
(sum-then-flag 2 9)                       ; => (0 :OK)
```

```listing
Disassembly of SUM-THEN-FLAG
2 required, 0 optional, 0 locals
    0  LOAD_LOCAL 0  ; A
    1  LOAD_LOCAL 1  ; B
    2  LOAD_FIXNUM 5
    3  GREATER
    4  JUMP_IF_NIL 8
    5  LOAD_FIXNUM 0
    6  SLIDE 1
    7  JUMP 10
    8  LOAD_LOCAL 1  ; B
    9  ADD
   10  LOAD_CONST 0  ; constant 0
   11  CALL_GLOBAL 1 2 tail 0  ; constant 1
   14  RETURN_MV
Constants:
    0  :OK
    1  LIST
```

In `first-over`, the `return-from` crosses the binding of
`*print-base*`, so it is `UNWIND 0 2`, which restores the depths
`SAVE_STATE 2` recorded in slots 2 and 3:

```lisp
(defun first-over (readings limit)
  (let ((*print-base* 10))
    (dolist (r readings)
      (when (> r limit) (return-from first-over r)))
    nil))
(disassemble 'first-over)
(first-over '(3 9 14) 8)                  ; => 9
```

```listing
Disassembly of FIRST-OVER
2 required, 0 optional, 4 locals
    0  SAVE_STATE 2
    1  LOAD_FIXNUM 10
    2  BIND_SPECIAL 0  ; constant 0
    3  LOAD_LOCAL 0  ; READINGS
    4  LOAD_NIL
    5  STORE_LOCAL 4  ; R
    6  STORE_LOCAL 5  ; REST620
    7  LOAD_LOCAL 5  ; REST620
    8  CALL_GLOBAL 1 1 single 0  ; constant 1
   11  JUMP_IF_NIL 13
   12  JUMP 29
   13  LOAD_LOCAL 5  ; REST620
   14  CAR
   15  DUP
   16  STORE_LOCAL 4  ; R
   17  LOAD_LOCAL 1  ; LIMIT
   18  GREATER
   19  JUMP_IF_NIL 25
   20  LOAD_LOCAL 4  ; R
   21  TO_MV
   22  UNWIND 0 2
   24  RETURN_MV
   25  LOAD_LOCAL 5  ; REST620
   26  CDR
   27  STORE_LOCAL 5  ; REST620
   28  JUMP 7
   29  LOAD_NIL
   30  STORE_LOCAL 4  ; R
   31  LOAD_NIL
   32  TO_MV
   33  RETURN_MV
Constants:
    0  *PRINT-BASE*
    1  ENDP
```

### Each op

Where an op's operand is "on the stack", it was pushed by its own
definition or loaded from its place, in operand order, before the op.

#### `const`

`load_nil` for NIL, `load_t` for T, `load_fixnum n` for a fixnum within
the signed 24-bit range, and `load_const k` for anything else.

-8388608 is the smallest signed
24-bit number, and 8388608 is one past the largest:

```lisp
(defun bin-label (code)
  (list nil t 7 -8388608 8388608 "bin" code))
(disassemble 'bin-label)
```

```listing
Disassembly of BIN-LABEL
1 required, 0 optional, 0 locals
    0  LOAD_NIL
    1  LOAD_T
    2  LOAD_FIXNUM 7
    3  LOAD_FIXNUM -8388608
    4  LOAD_CONST 0  ; constant 0
    5  LOAD_CONST 1  ; constant 1
    6  LOAD_LOCAL 0  ; CODE
    7  CALL_GLOBAL 2 7 tail 0  ; constant 2
   10  RETURN_MV
Constants:
    0  8388608
    1  "bin"
    2  LIST
```

#### `const_sf`

`load_const k`, where k is the single-float.

#### `param`

Nothing: parameter p is in slot p. Its uses load slot p.

#### `rest_arg`

`rest_arg i`, where i is the slot the result is kept in.

#### `check_keys`

`check_keys k`, with allow in the next word.

#### `key_arg`

A `key_arg` whose one use is a `branch_unbound` is lowered with it:
`key_arg k` followed by the words i and target, where i is the slot of
the phi the value flows into and target is the bound successor. The
unbound successor follows, and stores the default into slot i.

In `label-box`, each default is the unbound successor of its
`key_arg`, and the next `key_arg` follows it with no `JUMP`:

```lisp
(defun label-box (&key (width 10) height)
  (list width height))
(disassemble 'label-box)
(label-box :height 4)                     ; => (10 4)
```

```listing
Disassembly of LABEL-BOX
0 required, 0 optional, more accepted, 2 locals
    0  CHECK_KEYS 0 0  ; constant 0
    2  KEY_ARG 1 0 7  ; constant 1, WIDTH
    5  LOAD_FIXNUM 10
    6  STORE_LOCAL 0  ; WIDTH
    7  KEY_ARG 2 1 12  ; constant 2, HEIGHT
   10  LOAD_NIL
   11  STORE_LOCAL 1  ; HEIGHT
   12  LOAD_LOCAL 0  ; WIDTH
   13  LOAD_LOCAL 1  ; HEIGHT
   14  CALL_GLOBAL 3 2 tail 0  ; constant 3
   17  RETURN_MV
Constants:
    0  #(:WIDTH :HEIGHT)
    1  :WIDTH
    2  :HEIGHT
    3  LIST
```

#### `pop_list`

`pop_list l`.

#### `check_end`

`check_end l`.

#### `list_key`

With its `branch_unbound`, as `key_arg` is: `list_key k`, then the
words l, i and target.

#### `check_list_keys`

`check_list_keys k`, then the words l and allow.

#### `load_slot`, `store_slot`

`load_local i`, `store_local i`.

#### `make_cell`

`make_cell i`.

#### `load_cell`, `store_cell`

`load_cell i`, `store_cell i`.

#### `load_closed`

`load_closed c`.

#### `load_closed_cell`, `store_closed_cell`

`load_closed_cell c`, `store_closed_cell c`.

#### `load_global`, `store_global`

`load_global k`, `store_global k`.

#### `load_function`, `store_function`

`load_function k`, `store_function k`.

#### `proclaim`

`proclaim k`, with the constant flag in the next word.

#### `bind_special`

The value on the stack, then `bind_special k`.

#### `unbind`

`unbind n`. A return from the frame undoes its bindings, so an `unbind`
directly before `return`, `return_mv` or a tail call is left out.

`log-level-name` binds `*print-base*` and returns with no `UNBIND`. The
call to `format` is not a tail call, since the binding is in effect
there:

```lisp
(defun log-level-name ()
  (let ((*print-base* 16))
    (format nil "~a" 255)))
(disassemble 'log-level-name)
(log-level-name)                          ; => "FF"
```

```listing
Disassembly of LOG-LEVEL-NAME
0 required, 0 optional, 0 locals
    0  LOAD_FIXNUM 16
    1  BIND_SPECIAL 0  ; constant 0
    2  LOAD_NIL
    3  LOAD_CONST 1  ; constant 1
    4  LOAD_FIXNUM 255
    5  CALL_GLOBAL 2 3 multiple 0  ; constant 2
    8  RETURN_MV
Constants:
    0  *PRINT-BASE*
    1  "~a"
    2  FORMAT
```

#### `save_dynamic`, `restore_dynamic`

`save_dynamic i`, `restore_dynamic i`.

#### `save_state`

`save_state i`.

#### `progv_bind`

Symbols and values on the stack, then `progv_bind`.

#### `make_closure`

The captured values on the stack, then `make_closure k` with their
count in the next word.

#### `call`

The function and the arguments on the stack, then `call` with the
argument count and mode in operand A and the next call-site number in
the next word. In tail mode, `return_mv` follows, for a callee the
machine cannot replace the frame with.

#### `call_global`

The arguments on the stack, then `call_global k`, the argument count
and mode, and the call-site number. In tail mode, `return_mv` follows.

#### `apply`

As `call`, with `apply` and no call-site word.

#### `spread_start`

`load_fixnum 0` and `store_local i`, where i is a frame slot that
counts the arguments.

#### `spread`

`mv_spread i`, with the same slot.

#### `call_spread`

`call_counted i` with the mode, after the function and every `spread`
have pushed their values.

Here slot 2 is the count, set to 0 by `spread_start`. Each `MV_SPREAD 2`
pushes the values of one `floor` and adds their count, and the call is
in tail mode, so `RETURN_MV` follows:

```lisp
(defun total-of-splits (a b)
  (multiple-value-call #'+ (floor a 12) (floor b 12)))
(disassemble 'total-of-splits)
(total-of-splits 30 50)                   ; => 14
```

```listing
Disassembly of TOTAL-OF-SPLITS
2 required, 0 optional, 1 locals
    0  LOAD_FUNCTION 0  ; constant 0
    1  LOAD_FIXNUM 0
    2  STORE_LOCAL 2
    3  LOAD_LOCAL 0  ; A
    4  LOAD_FIXNUM 12
    5  CALL_GLOBAL 1 2 multiple 0  ; constant 1
    8  MV_SPREAD 2
    9  LOAD_LOCAL 1  ; B
   10  LOAD_FIXNUM 12
   11  CALL_GLOBAL 1 2 multiple 1  ; constant 1
   14  MV_SPREAD 2
   15  CALL_COUNTED 2 tail
   16  RETURN_MV
Constants:
    0  +
    1  FLOOR
```

#### `to_mv`

`to_mv`.

#### `values`

The values on the stack, then `values n`.

#### `values_list`

`values_list`.

#### `mv_primary`

`mv_primary`.

#### `mv_ref`

The `mv_ref`s of one `mv` for j from 0 to n-1, in a row, are one
`mv_push n`, which leaves value 0 lowest on the stack.

`multiple-value-bind` of two variables is one `MV_PUSH 2`. The stores
after it take the top value first, so `LOOSE`, value 1, is stored before
`BOXES`:

```lisp
(defun split-count (total)
  (multiple-value-bind (boxes loose) (floor total 12)
    (list boxes loose)))
(disassemble 'split-count)
(split-count 30)                          ; => (2 6)
```

```listing
Disassembly of SPLIT-COUNT
1 required, 0 optional, 2 locals
    0  LOAD_LOCAL 0  ; TOTAL
    1  LOAD_FIXNUM 12
    2  CALL_GLOBAL 0 2 multiple 0  ; constant 0
    5  MV_PUSH 2
    6  STORE_LOCAL 1  ; LOOSE
    7  DUP
    8  STORE_LOCAL 2  ; BOXES
    9  LOAD_LOCAL 1  ; LOOSE
   10  CALL_GLOBAL 1 2 tail 1  ; constant 1
   13  RETURN_MV
Constants:
    0  FLOOR
    1  LIST
```

#### `mv_list`

`mv_list`.

#### `save_mv`, `restore_mv`

`save_mv`, `restore_mv`. A `saved` value is two stack entries, the
values and their count.

#### `errors_ok`

`errors_ok`.

#### `enter_block`

`enter_block i`, then the words for the landing block's offset and the
level.

#### `enter_tagbody`

`enter_tagbody i`, then the words for the jump table's number and the
level. The table holds the offset of each tag's block.

#### `enter_catch`

The tag on the stack, then `enter_catch` with the landing block's
offset in operand A, then the level.

#### `enter_cleanup`

`enter_cleanup` with the cleanup block's offset in operand A, then the
level.

#### `enter_errors`

`enter_errors` with the failure block's offset in operand A, then the
kind and the level.

#### `leave`

`leave`.

#### `unwind`

`unwind level`, then a word holding the state slot, with the keep flag
at bit 23.

#### `landing`

Nothing. The machine puts the values in the register, or the in-flight
exit on the stack, before it continues at the block.

#### `pending_normal`

`load_fixnum -1`, on top of the two entries `save_mv` pushed. That is
the marker `end_cleanup` reads as a normal exit.

#### `add`, `sub`, `mul`, `inc`, `dec`

`add`, `sub`, `mul`, `inc`, `dec`.

#### `less`, `greater`, `less_equal`, `greater_equal`, `num_equal`

`less`, `greater`, `less_equal`, `greater_equal`, `num_equal`. These
push T or NIL, which is how every `bool` is kept in bytecode.

#### `eq`, `not`, `cons`, `car`, `cdr`

`eq`, `not`, `cons`, `car`, `cdr`. A `branch` on a `not` whose one use
is the branch is `jump_if_true` on the operand of the `not`.

#### `fix_add`, `fix_sub`, `fix_mul`, `fix_inc`, `fix_dec`

`add_fixnums`, `sub_fixnums`, `mul_fixnums`, `inc_fixnum`,
`dec_fixnum`.

#### `fix_less`, `fix_greater`, `fix_less_equal`, `fix_greater_equal`, `fix_num_equal`

`less_fixnums`, `greater_fixnums`, `less_equal_fixnums`,
`greater_equal_fixnums`, `num_equal_fixnums`.

#### `sf_add`, `sf_sub`, `sf_mul`

`add_single_floats`, `sub_single_floats`, `mul_single_floats`. These
read and write boxed single-floats, so an `sf` value is kept boxed in
bytecode.

#### `sf_less`, `sf_greater`, `sf_less_equal`, `sf_greater_equal`, `sf_num_equal`

`less_single_floats`, `greater_single_floats`,
`less_equal_single_floats`, `greater_equal_single_floats`,
`num_equal_single_floats`.

#### `box_sf`, `unbox_sf`, `box_bool`

Nothing. Bytecode keeps single-floats boxed and conditions as T or NIL
already.

#### `check_type`

`check_type k`, which leaves the value on the stack as the result.

#### `interpret`

`interpret k`.

#### `jump`

`jump target`, unless the target is laid out next.

#### `branch`

As under "Blocks".

#### `branch_unbound`

On a `param`: `optional_arg p` with the bound block's offset in the next
word, falling into the unbound block. On a `key_arg` or `list_key`, as
lowered with it above.

```lisp
(defun ship-order (count &optional (carrier "ups"))
  (list count carrier))
(disassemble 'ship-order)
(ship-order 3)                            ; => (3 "ups")
```

```listing
Disassembly of SHIP-ORDER
1 required, 1 optional, 0 locals
    0  OPTIONAL_ARG 1 4
    2  LOAD_CONST 0  ; constant 0
    3  STORE_LOCAL 1  ; CARRIER
    4  LOAD_LOCAL 0  ; COUNT
    5  LOAD_LOCAL 1  ; CARRIER
    6  CALL_GLOBAL 1 2 tail 0  ; constant 1
    9  RETURN_MV
Constants:
    0  "ups"
    1  LIST
```

#### `branch_bound`

`jump_if_bound k` with the bound block's offset in the next word.

A `defvar` is `proclaim`, `branch_bound`, and the `store_global` the
unbound block makes:

```lisp
(defun define-limit ()
  (defvar *reorder-limit* 25))
(disassemble 'define-limit)
```

```listing
Disassembly of DEFINE-LIMIT
0 required, 0 optional, 0 locals
    0  PROCLAIM 0 0  ; constant 0
    2  JUMP_IF_BOUND 0 6  ; constant 0
    4  LOAD_FIXNUM 25
    5  STORE_GLOBAL 0  ; constant 0
    6  LOAD_CONST 0  ; constant 0
    7  RETURN
Constants:
    0  *REORDER-LIMIT*
```

#### `branch_atom`

`jump_if_atom l` with the atom block's offset in the next word.

In `parse-entry`, slot 1 holds the rest of the list. `POP_LIST 1` takes
`sku`, `JUMP_IF_ATOM 1 9` goes to the default for `count` when the list
has run out, and `CHECK_END 1` signals when anything is left over:

```lisp
(defun parse-entry (entry)
  (destructuring-bind (sku &optional (count 1)) entry
    (list sku count)))
(disassemble 'parse-entry)
(parse-entry '("A-100"))                  ; => ("A-100" 1)
```

```listing
Disassembly of PARSE-ENTRY
1 required, 0 optional, 3 locals
    0  LOAD_LOCAL 0  ; ENTRY
    1  STORE_LOCAL 1
    2  POP_LIST 1
    3  STORE_LOCAL 2  ; SKU
    4  JUMP_IF_ATOM 1 9
    6  POP_LIST 1
    7  STORE_LOCAL 3  ; COUNT
    8  JUMP 11
    9  LOAD_FIXNUM 1
   10  STORE_LOCAL 3  ; COUNT
   11  CHECK_END 1
   12  LOAD_LOCAL 2  ; SKU
   13  LOAD_LOCAL 3  ; COUNT
   14  CALL_GLOBAL 0 2 tail 0  ; constant 0
   17  RETURN_MV
Constants:
    0  LIST
```

#### `return`, `return_mv`

`return`, `return_mv`.

#### `return_from`

The values in the register and the block id on the stack, then
`return_from`.

#### `go`

The tagbody id on the stack, then `go` with the tag index.

#### `throw`

The tag on the stack and the values in the register, then `throw`.

#### `end_cleanup`

`end_cleanup`, followed by the block it continues to.

## Native code

`src/compiler/native.zig` makes machine code for a function from its IR
when `EXT:*NATIVE-CODE*` is true at `compile` time, which it is by
default, and the target is aarch64 or x86_64. It handles parameters, constants, copies,
`box_bool`, `box_sf`, `unbox_sf`, `save_state` (which native code does
not need, so it emits nothing), `jump`, `branch`, `return`, the
generic, `fix_` and `sf_` arithmetic and comparison ops, `eq`, `not`,
`car`, `cdr`, `cons`, `check_type`, `load_global`, `store_global`,
`load_function`, `call_global` and `call` in `single` or `tail`
mode, `enter_catch` and `leave`, a `landing` that nothing reads or that
only an `mv_primary` reads, and `throw` of the `to_mv` of one value. A
function holding any other op, or any other value kept as an `mv`, stays
bytecode. A `catch` whose value is used as one value, or not used,
compiles its body for one value, so its landing is read by an
`mv_primary`. So does a function that makes a closure,
or one with `&optional`, `&rest` or `&key` parameters. A lambda inside the
function, such as the one a `defun` in a compiled top-level form
defines, gets machine code of its own on the same terms. A reference to
a variable of an enclosing function is not among the forms the backend
handles.

The code holds addresses of the session that compiled it in five
places: a symbol, the function cell of a symbol a call or `function`
reaches, the value cell of a global variable, a constant slot of the
function, and the word that says a Ctrl-C waits to be taken. Each is an 8-byte word, in the literal
pool after the code on aarch64 and in a `movabs` on x86_64, and the
assembler records its offset as a relocation. A fasl or an image saves
the code with those words zeroed, and the loader writes its own
session's addresses there before it maps the code
([FASL format](/docs/fasl-format)).

Native code is called by the VM, or by other native code, with its
arguments in the first slots of a VM stack frame. The VM enters it
through `enter(ctx, frame, code)`, a C function that saves the
registers native code keeps for the whole run, loads them, and calls
`code`:

- the context register gets `ctx`, the address of a context record,
  `native.Context`, with fields `limit` (the highest VM stack address a
  frame may reach), `floor` (the lowest machine stack address native
  code may reach), `err`, `nil`, `t`, the addresses of the runtime
  entries `fallback`, `call`, `primary` and `retarget`, the VM and the
  evaluator, `entry`, the address of the frame the VM entered native
  code with, `fp` and `frame`, described under native frames in
  backtraces below, and `cons_window`, the address of the heap's cons
  window, which holds the address of its next free cell and of the end
  of its cells;
- the NIL and T registers get `nil` and `t`;
- the frame register gets `frame`, the address of the frame's slot 0.

Native code never changes the context, NIL and T registers, and returns
with the frame register as it found it. It returns two words, in x0 and x1 on aarch64 and rax and rdx on
x86_64: a value and a status. Status 0 means the value is the one value
returned. Status 1 means the values are in the evaluator's values
register. Status 2 means an error is in flight, its `@intFromError` in
`err`, and the VM turns it back into the Zig error.

The runtime entries return a value and a status the same way:

- `fallback(ctx, which, args, count)` runs the slow path `which`
  names: it calls the standard function for a primitive whose operands
  are not fixnums, or whose fixnum result overflowed, as `VM.fallback`
  does, and the same for `car` or `cdr` of a value that is not a cons.
  It also allocates a cons, checks a value against a type a tag test
  does not decide, reads a global variable or function whose cell held
  the unbound marker, signaling the error if it still does, and takes a
  waiting Ctrl-C. For a `catch` it establishes the catch and gives it
  up, throws, and decides where a failure inside the catch goes;
- `call(ctx, symbol, args, count, multiple)` calls the function in a
  symbol's function cell, for a callee that has no native code or does
  not take that many arguments;
- `primary(ctx)` gives the primary value of the values register, after
  a callee returned status 1 where one value is wanted;
- `retarget(ctx, function, count)` makes the call the VM entered native
  code for stand for `function` with `count` arguments, keeping the call
  it replaces as a tail caller, as a bytecode tail call does. A direct
  tail call from that frame calls it before jumping.

Each takes its arguments from frame slots. The entry sets the VM stack
top to the slot past the last argument, so a collection marks every
slot below it.

A call to a global function loads the symbol's function cell and checks
that it holds a function with native code that takes exactly as many
arguments as the call passes. When it does, the call stores the
function to the slot past the frame's own and the arguments to the slots
after it, moves the frame register to the arguments' slots, calls the
native entry, and moves the frame register back. There is no VM frame
in between, and the callee's function is in the slot just below its
frame. Otherwise it goes through `call`. A call in `tail` mode that
takes the direct path copies the arguments down to the frame's first
slots, pops its machine frame, and jumps to the callee's entry, so the
callee's frame replaces this one and a loop of tail calls runs in
constant stack.

### Registers and slots

aarch64 keeps the context in x19, the frame address in x20, and NIL and
T in x21 and x22. Values are allocated to x2 through x14, and x15, x16
and x17 are scratch. x86_64 keeps the context in rbx, the frame in r12,
and NIL and T in r13 and r14, allocates values to rcx, rdx, rsi, rdi, r8
and r9, and uses rax, r10 and r11 as scratch. A `cons` also uses x0 and
x1 on aarch64, and r15 on x86_64, which `enter` saves, to hold the cons
window's address and end.

Allocation is a linear scan over each value's live interval, from a
liveness pass over the blocks in order. The pool registers are ones the
C calling convention lets a callee change, so:

- a value live across a call is kept in a frame slot;
- a register value live across a slow path gets a slot it is saved to
  before the runtime entry and reloaded from after it;
- when the pool runs out, the value whose interval ends last goes to a
  slot.

These slots follow the arguments, and the slots that pass arguments to
calls and runtime entries follow them. A `phi` is a parallel move on
each edge into its block.

Before the first block that calls a function, writes a slot, or has a
slow path past the entry block, the function compares the machine stack
pointer with `floor`, compares the end of its slots with `limit`, and
fills its slots with NIL, so a collection never reads a stale word in
them. Either check failing returns status 2 with `StackExhausted`. When
the entry block needs none of this, the setup moves into the blocks
that do, so the base case of a recursive function returns without it.

A function pushes a machine frame, the caller's frame pointer and its
return address, at its start. When the setup has moved out of the entry
block and no block runs both before the setup and after it, the machine
frame moves with the setup, and the blocks before it return with no
machine frame at all. A slow path in the entry block then pushes the
machine frame for its runtime call and pops it before going back.

A slow path, the code a primitive runs when its operands are not
fixnums or its result overflows, is placed after the function body, so
the fixnum case falls through. `car` and `cdr` test for the cons tag
and load the field, and go to the slow path for anything else, nil
included. `check_type` tests the tag for `fixnum`, `single-float`,
`cons` and `list`, and goes to the slow path for any other type.
`load_global` and `load_function` load the cell and go to the slow path
when it holds the unbound marker. `store_global` stores to the value
cell. `cons` takes a cell from the heap's cons window, described in
[The collector](/docs/gc), by moving the window's top 16 bytes up, and
goes to the slow path when the window has no cell left. The slow path
refills the window. `sf_add`, `sf_sub` and `sf_mul` go to the slow path
when the result is infinite or not a number, or when a product of two
floats that are not zero is zero, and the standard function signals the
error. An `sf_` compare is false when an operand is not a number. A compare used only by a
branch, or by a `not` used only by a branch, becomes one compare and
conditional branch.

A `call_global` of `aref` or `svref` with one index, or of `%set-aref`
or `%set-svref`, which `setf` of them expands to, reads or writes the
element inline when the first argument is a vector of rank 1 that is
not displaced and the index is a fixnum below its length. `svref` and
`%set-svref` also need a simple vector, and `%set-aref` a vector of
element type T. A write is inline only for a value that is not a
pointer, since storing a pointer needs the collector's write barrier.
Anything else makes the call.

A `call` puts the function it calls in the slot before the arguments,
where a direct call keeps its callee, and calls its machine code
directly when it is a function with machine code taking that many
arguments, as `call_global` does with a symbol's function. Anything
else, a symbol included, goes through the runtime, which signals
`type-error` for a value that is not a function.

`enter_catch` establishes the catch through `fallback` and keeps its id
in a frame slot of its own. Each failure inside the catch, of a call or
a slow path, goes to a stub that passes the id to `fallback`. That
offers the failure to the handlers while the catch is still in force,
as the VM does for its own handlers, and gives the catch up. A throw to
the catch comes back as status 0 with the thrown value, and the stub
jumps to the landing block. Anything else comes back as status 2 and
goes to the next catch out, or out of the function. `leave` gives the
catch up when the body returns. `enter_catch`, `leave` and `throw` are
calls, so a value live across one, and so every value the landing
block reads, is kept in a frame slot.

A block that a later block jumps back to, the head of a loop, starts by
loading the interrupt word and going to a slow path when it is not
zero, so a Ctrl-C stops a loop that makes no call.

aarch64 loads a constant that does not fit an immediate, such as the
address of a symbol's function cell, from a literal pool after the
code.

### Native frames in backtraces

A call from native code to native code pushes no entry onto the calls
in progress, which `backtrace` and the debugger read. The VM pushes one
for the native function it calls, and the rest are listed when native
code makes a runtime call:

- before calling `fallback` or `call`, native code stores its machine
  frame pointer and its frame's address in the context record, as `fp`
  and `frame`;
- the runtime entry records the context as pending. Before anything
  reads the calls in progress or pushes another, the evaluator walks
  from there to the frame the VM entered native code with, which the
  context record holds as `entry`, so a runtime call that does neither,
  such as a cons allocation, walks nothing. Each native
  frame's function is in the slot below the frame, its arguments are its
  first slots, and its caller's frame pointer and return address are in
  its machine frame. The call that returns there records how many slots
  into the caller's frame the callee's frame starts, which gives the
  caller's frame. A direct tail call from a frame past `entry`
  stores the new function in that slot, and a call through `call` stores
  NIL in it;
- the code each return address falls in is found by address among the
  code with machine code the evaluator keeps, and the call that returns
  there gives the position the call was written at. `compile` records
  that position for each call when it makes the machine code;
- the walk lists those calls among the calls in progress, and the entry
  takes them off again when it returns or a non-local exit leaves it.

A non-local exit, a `throw`, a `return-from` or `go` to an enclosing
form, or a condition handled outside, leaves native frames as a status
of 2 that each one returns to its caller, so nothing walks them to
unwind.

`load` in `src/compiler/executable_memory.zig` maps memory, copies a
function's machine code into it, and makes it executable:

- on macOS on aarch64, the mapping is `MAP_JIT`. The thread is switched
  to writing with `pthread_jit_write_protect_np(0)` for the copy and
  back to running after it, and `sys_icache_invalidate` clears the
  instruction cache for the new code;
- on Linux on x86_64, the mapping is made readable and writable, and
  `mprotect` makes it readable and executable after the copy.

On other targets `load` returns `error.Unsupported`.

`src/compiler/aarch64.zig` and `src/compiler/x86_64.zig` encode the
instructions native code is made of. An aarch64 encoder returns one
instruction word. The x86_64 encoders append to a `Code` buffer and pick
the shortest form for an immediate or a displacement, as an assembler
does. A branch offset is in bytes from the start of the branch on both.
`tests/codegen/aarch64.s` and `tests/codegen/x86_64.s` list one of each
encoded form. The build assembles them with `zig cc`, and a test
compares the encoders' bytes with the assembler's, instruction by
instruction.

`src/compiler/decode_aarch64.zig` and `src/compiler/decode_x86_64.zig`
turn those forms back into assembler text, which is what `disassemble`
lists. A word or byte in any other form is listed as `.word` or
`.byte`. A test decodes the bytes `zig cc` assembled from the two `.s`
files and compares each line with the source line.

`disassemble` lists the machine code after the bytecode, under a
heading with the architecture and the length in bytes. Each line has
the instruction's offset in bytes. On aarch64 the literal pool follows
the instructions as `.quad` words. A word that holds an address of the
session is listed as zero, as a fasl saves it, with a note saying what
the loader puts there: `function` and the symbol for a function cell,
`symbol` and the symbol for a symbol, or `constant` and the slot for a
constant. A call to a global function compiled from a file has a note
with the line it was written on:

```lisp
(defun shelf-total (shelves per-shelf)
  (+ shelves per-shelf))
(compile 'shelf-total)
(disassemble 'shelf-total)
(shelf-total 12 48)                       ; => 60
```

On aarch64:

```listing
Disassembly of SHELF-TOTAL
2 required, 0 optional, 0 locals
    0  LOAD_LOCAL 0  ; SHELVES
    1  LOAD_LOCAL 1  ; PER-SHELF
    2  ADD
    3  RETURN
Machine code, aarch64, 156 bytes
    0  ldr x16, [x20]
    4  ldr x17, [x20, #8]
    8  orr x15, x16, x17
   12  tst x15, #0x7
   16  b.ne .+24
   20  adds x2, x16, x17
   24  b.vs .+16
   28  mov x0, x2
   32  movz x1, #0x0
   36  ret
   40  str x16, [x20, #16]
   44  str x17, [x20, #24]
   48  stp x29, x30, [sp, #-16]!
   52  add x29, sp, #0
   56  add x16, sp, #0
   60  ldr x17, [x19, #8]
   64  cmp x16, x17
   68  b.lo .+68
   72  add x16, x20, #32
   76  ldr x17, [x19]
   80  cmp x16, x17
   84  b.hi .+52
   88  str x29, [x19, #96]
   92  str x20, [x19, #104]
   96  mov x0, x19
  100  movz x1, #0x0
  104  add x2, x20, #16
  108  movz x3, #0x2
  112  ldr x16, [x19, #40]
  116  blr x16
  120  cbnz x1, .+28
  124  mov x2, x0
  128  ldp x29, x30, [sp], #16
  132  b .-104
  136  movz x16, #0xab
  140  str x16, [x19, #16]
  144  movz x1, #0x2
  148  ldp x29, x30, [sp], #16
  152  ret
Constants:
```

## Example: `sum-below`

`tests/disassemble-golden/sum-below.lisp`:

```lisp
(defun sum-below (limit)
  (declare (type (integer 0 1000000) limit)
           (optimize (safety 0)))
  (let ((sum 0)
        (i 0))
    (declare (type fixnum sum i))
    (tagbody
     next
       (when (>= i limit)
         (return-from sum-below sum))
       (setq sum (+ sum i))
       (setq i (1+ i))
       (go next))))
```

`(sum-below 10)` returns 45.

### Tree and types

The block `sum-below` is not dynamic and is in tail position, so the
`return-from` is a return. The tagbody is not dynamic. `limit` has the
type `fixnum[0,1000000]`. `sum` and `i` are declared `fixnum` and are
assigned, so their phis have the type of the whole fixnum range.
`(+ sum i)` and `(1+ i)` can overflow, so their results are `unknown`. Safety is 0, so no declaration is
checked.

Slots: 0 is `LIMIT`, 1 and 2 are the block's state, 3 is `I` and 4 is
`SUM`.

### IR

`tests/disassemble-golden/sum-below.ir` holds the IR:

```
B0:
  %0 = param 0 : val fixnum[0,1000000]  ; LIMIT
  save_state 1
  %1 = const 0 : val fixnum[0,0]
  %2 = const 0 : val fixnum[0,0]
  %3 = copy %2 : val fixnum[0,0]  ; I
  %4 = copy %1 : val fixnum[0,0]  ; SUM
  jump B1

B1:
  %5 = phi [B0: %3] [B4: %11] : val fixnum  ; I
  %6 = phi [B0: %4] [B4: %9] : val fixnum  ; SUM
  %7 = fix_greater_equal %5, %0 : bool
  branch %7, B2, B3

B2:
  return %6

B3:
  jump B4

B4:
  %8 = fix_add %6, %5 : val unknown
  %9 = copy %8 : val fixnum  ; SUM
  %10 = fix_inc %5 : val unknown
  %11 = copy %10 : val fixnum  ; I
  jump B1
```

The bindings of `sum` and `i` are the copies `%4` and `%3`, and the
`setq`s are the copies `%9` and `%11`. B1 is the block of the tag
`next`, with a phi for each of the two variables, since both are
assigned. B3 is the empty block the `when` with no `else` falls into.
Building also made a block after the tagbody for its NIL result. No
path reaches it, since the tagbody ends in a `go`, so it is not in the
IR.

### Bytecode

Places: `%0` is slot 0. The copies and phis of `SUM` go to slot 4 and
those of `I` to slot 3. The constants, `%7`, and the results of
`fix_add` and `fix_inc` are each used once and stay on the stack.

B0 pushes the two constants, and the copies store them top first: `I`,
then `SUM`. B4's copies were stored to the phis' slots where they were
made, so its `jump` adds no stores. B3 is empty, so the `jump` from it
to B4 is left out, and the `branch` in B1 is `JUMP_IF_NIL` to B3 with
B2 laid out next.

```
    0  SAVE_STATE 1
    1  LOAD_FIXNUM 0
    2  LOAD_FIXNUM 0
    3  STORE_LOCAL 3  ; I
    4  STORE_LOCAL 4  ; SUM
    5  LOAD_LOCAL 3  ; I
    6  LOAD_LOCAL 0  ; LIMIT
    7  GREATER_EQUAL_FIXNUMS
    8  JUMP_IF_NIL 11
    9  LOAD_LOCAL 4  ; SUM
   10  RETURN
   11  LOAD_LOCAL 4  ; SUM
   12  LOAD_LOCAL 3  ; I
   13  ADD_FIXNUMS
   14  STORE_LOCAL 4  ; SUM
   15  LOAD_LOCAL 3  ; I
   16  INC_FIXNUM
   17  STORE_LOCAL 3  ; I
   18  JUMP 5
```

`tests/disassemble-golden/sum-below.expected` holds this listing.

### Native code

The machine code below is what `src/compiler/native.zig` makes for
`sum-below` compiled with `EXT:*NATIVE-CODE*` true. The labels and
comments are added.

`I` (`%5`, `%11`) and `SUM` (`%6`, `%9`) are kept in pool registers,
x2 and x3 on aarch64 and rcx and rdx on x86_64. `LIMIT` is a parameter,
so it stays in slot 0 and is loaded from there. Their values are tagged
fixnums: the compare is a signed compare of the two words, the add is
an add of the two words, and `1+` adds 8, which is 1 shifted left 3. A
tagged fixnum has the range of a 64-bit word shifted right 3, so a
64-bit signed overflow of the tagged add is a fixnum overflow, and the
overflow flag tests it.

Slot 1 is where `I` is saved across the interrupt check and the
`fix_add` slow path, since `fix_inc` reads it after. Slot 2 is where
`SUM` is saved across the `fix_inc` slow path, and slot 3 is where the
`SUM` that comes into B1 is saved across the interrupt check. Slots 4
and 5 pass the operands to `fallback`. The setup checks the stacks and
fills slots 1 to 3 with NIL. It stays in the entry block, since B1, the
first block with a slow path, is also reached from B4. `save_state`
emits nothing.

The B0 to B1 edge moves `%3` into `I` and `%4` into `SUM`, a swap of
the two registers that hold the constants. B1 is the head of the loop,
since B4 jumps back to it, so it starts by testing the interrupt word.
The listings show the code with the words a loader patches zeroed, so
the interrupt word's address reads 0.

aarch64:

```
sum_below:                          ; x19 = context, x20 = slot 0
    stp   x29, x30, [sp, #-0x10]!   ; machine frame
    mov   x29, sp
    mov   x16, sp                   ; setup: machine stack
    ldr   x17, [x19, #0x8]          ;   against floor
    cmp   x16, x17
    b.lo  exhausted
    add   x16, x20, #0x30           ;   end of slot 5
    ldr   x17, [x19]                ;   against limit
    cmp   x16, x17
    b.hi  exhausted
    str   x21, [x20, #0x8]          ;   NIL to slots 1,
    str   x21, [x20, #0x10]         ;   2
    str   x21, [x20, #0x18]         ;   and 3
    mov   x2, #0x0                  ; %1
    mov   x3, #0x0                  ; %2
    mov   x17, x2                   ; edge B0 to B1
    mov   x2, x3
    mov   x3, x17
B1:
    ldr   x15, interrupt_word       ; the interrupt word's address
    ldr   x15, [x15]
    cbnz  x15, interrupted
after_check:
    ldr   x17, [x20]                ; LIMIT
    cmp   x2, x17                   ; %7 = fix_greater_equal I, LIMIT
    b.lt  B4
    mov   x0, x3                    ; return SUM
    mov   x1, #0x0                  ; status: one value
    ldp   x29, x30, [sp], #0x10
    ret
B4:
    adds  x15, x3, x2               ; %8 = fix_add SUM, I
    b.vs  add_overflow
    mov   x3, x15                   ; %9
after_add:
    adds  x15, x2, #0x8             ; %10 = fix_inc I
    b.vs  inc_overflow
    mov   x2, x15                   ; %11
after_inc:
    b     B1
interrupted:
    str   x2, [x20, #0x8]           ; save I to slot 1
    str   x3, [x20, #0x18]          ; save SUM to slot 3
    str   x29, [x19, #0x60]         ; machine frame to fp
    str   x20, [x19, #0x68]         ; frame to frame
    mov   x0, x19
    mov   x1, #0x10                 ; fallback: take the interrupt
    add   x2, x20, #0x20
    mov   x3, #0x0                  ; no operands
    ldr   x16, [x19, #0x28]         ; fallback entry
    blr   x16
    cbnz  x1, epilogue              ; status 2 goes to the caller
    ldr   x2, [x20, #0x8]           ; reload I
    ldr   x3, [x20, #0x18]          ; reload SUM
    b     after_check
add_overflow:
    str   x3, [x20, #0x20]          ; operands to slots 4
    str   x2, [x20, #0x28]          ;   and 5
    str   x2, [x20, #0x8]           ; save I to slot 1
    str   x29, [x19, #0x60]
    str   x20, [x19, #0x68]
    mov   x0, x19
    mov   x1, #0x0                  ; fallback +
    add   x2, x20, #0x20
    mov   x3, #0x2
    ldr   x16, [x19, #0x28]
    blr   x16
    cbnz  x1, epilogue
    mov   x3, x0                    ; the bignum, to SUM
    ldr   x2, [x20, #0x8]           ; reload I
    b     after_add
inc_overflow:
    str   x2, [x20, #0x20]          ; operand to slot 4
    str   x3, [x20, #0x10]          ; save SUM to slot 2
    str   x29, [x19, #0x60]
    str   x20, [x19, #0x68]
    mov   x0, x19
    mov   x1, #0x7                  ; fallback 1+
    add   x2, x20, #0x20
    mov   x3, #0x1
    ldr   x16, [x19, #0x28]
    blr   x16
    cbnz  x1, epilogue
    mov   x2, x0                    ; to I
    ldr   x3, [x20, #0x10]          ; reload SUM
    b     after_inc
exhausted:
    mov   x16, #0xac                ; StackExhausted
    str   x16, [x19, #0x10]         ;   to err
    mov   x1, #0x2                  ; status: failed
epilogue:
    ldp   x29, x30, [sp], #0x10
    ret
    brk   #0x0                      ; aligns the pool to 8 bytes
interrupt_word:
    .quad 0x0
```

x86_64, System V:

```
sum_below:                          ; rbx = context, r12 = slot 0
    push  rbp                       ; machine frame
    mov   rbp, rsp
    cmp   rsp, qword ptr [rbx + 0x8]   ; setup: machine stack against floor
    jb    exhausted
    lea   rax, [r12 + 0x30]         ;   end of slot 5
    cmp   rax, qword ptr [rbx]      ;   against limit
    ja    exhausted
    mov   qword ptr [r12 + 0x8], r13   ;   NIL to slots 1,
    mov   qword ptr [r12 + 0x10], r13  ;   2
    mov   qword ptr [r12 + 0x18], r13  ;   and 3
    xor   ecx, ecx                  ; %1
    xor   edx, edx                  ; %2
    mov   r11, rcx                  ; edge B0 to B1
    mov   rcx, rdx
    mov   rdx, r11
B1:
    movabs r10, 0x0                 ; the interrupt word's address
    cmp   qword ptr [r10], 0x0
    jne   interrupted
after_check:
    mov   r11, qword ptr [r12]      ; LIMIT
    cmp   rcx, r11                  ; %7 = fix_greater_equal I, LIMIT
    jl    B4
    mov   rax, rdx                  ; return SUM
    xor   edx, edx                  ; status: one value
    pop   rbp
    ret
B4:
    mov   r10, rdx                  ; %8 = fix_add SUM, I
    add   r10, rcx
    jo    add_overflow
    mov   rdx, r10                  ; %9
after_add:
    mov   r10, rcx                  ; %10 = fix_inc I
    add   r10, 0x8
    jo    inc_overflow
    mov   rcx, r10                  ; %11
after_inc:
    jmp   B1
interrupted:
    mov   qword ptr [r12 + 0x8], rcx   ; save I to slot 1
    mov   qword ptr [r12 + 0x18], rdx  ; save SUM to slot 3
    mov   qword ptr [rbx + 0x60], rbp  ; machine frame to fp
    mov   qword ptr [rbx + 0x68], r12  ; frame to frame
    mov   rdi, rbx
    mov   esi, 0x10                 ; fallback: take the interrupt
    lea   rdx, [r12 + 0x20]
    xor   ecx, ecx                  ; no operands
    mov   rax, qword ptr [rbx + 0x28]  ; fallback entry
    call  rax
    test  rdx, rdx
    jne   epilogue                  ; status 2 goes to the caller
    mov   rcx, qword ptr [r12 + 0x8]   ; reload I
    mov   rdx, qword ptr [r12 + 0x18]  ; reload SUM
    jmp   after_check
add_overflow:
    mov   qword ptr [r12 + 0x20], rdx  ; operands to slots 4
    mov   qword ptr [r12 + 0x28], rcx  ;   and 5
    mov   qword ptr [r12 + 0x8], rcx   ; save I to slot 1
    mov   qword ptr [rbx + 0x60], rbp
    mov   qword ptr [rbx + 0x68], r12
    mov   rdi, rbx
    xor   esi, esi                  ; fallback +
    lea   rdx, [r12 + 0x20]
    mov   ecx, 0x2
    mov   rax, qword ptr [rbx + 0x28]
    call  rax
    test  rdx, rdx
    jne   epilogue
    mov   rdx, rax                  ; the bignum, to SUM
    mov   rcx, qword ptr [r12 + 0x8]   ; reload I
    jmp   after_add
inc_overflow:
    mov   qword ptr [r12 + 0x20], rcx  ; operand to slot 4
    mov   qword ptr [r12 + 0x10], rdx  ; save SUM to slot 2
    mov   qword ptr [rbx + 0x60], rbp
    mov   qword ptr [rbx + 0x68], r12
    mov   rdi, rbx
    mov   esi, 0x7                  ; fallback 1+
    lea   rdx, [r12 + 0x20]
    mov   ecx, 0x1
    mov   rax, qword ptr [rbx + 0x28]
    call  rax
    test  rdx, rdx
    jne   epilogue
    mov   rcx, rax                  ; to I
    mov   rdx, qword ptr [r12 + 0x10]  ; reload SUM
    jmp   after_inc
exhausted:
    mov   qword ptr [rbx + 0x10], 0xac ; StackExhausted to err
    mov   edx, 0x2                  ; status: failed
epilogue:
    pop   rbp
    ret
```

The push of `rbp` and the return address leave the stack 16-byte
aligned at each `call`, as System V requires. 0xac is
`@intFromError(error.StackExhausted)` in the build the listings come
from.

Once `SUM` holds a bignum after an overflow, the next `fix_add` treats
it as a fixnum and adds its tagged word. Safety 0 trusts the `fixnum`
declaration, and the VM's `ADD_FIXNUMS` does the same.

`tests/disassemble-golden/sum-below.aarch64` and
`tests/disassemble-golden/sum-below.x86_64` hold these listings as the
decoders in `src/compiler/decode_aarch64.zig` and
`src/compiler/decode_x86_64.zig` write them, and a test checks that the
backend still makes them.
