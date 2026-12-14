(function () {
  'use strict';

  const LISP_KEYWORDS = new Set([
    'block', 'catch', 'eval-when', 'flet', 'function', 'go', 'if', 'labels',
    'let', 'let*', 'load-time-value', 'locally', 'macrolet', 'multiple-value-call',
    'multiple-value-prog1', 'progn', 'progv', 'quote', 'return-from', 'setq',
    'symbol-macrolet', 'tagbody', 'the', 'throw', 'unwind-protect',
    'and', 'or', 'not', 'when', 'unless', 'cond', 'case', 'ecase', 'typecase',
    'etypecase', 'do', 'do*', 'dolist', 'dotimes', 'loop', 'lambda', 'return',
    'setf', 'incf', 'decf', 'push', 'pop', 'declare', 'declaim', 'in-package',
    'handler-case', 'handler-bind', 'restart-case', 'restart-bind',
    'ignore-errors', 'multiple-value-bind', 'destructuring-bind',
    'with-open-file', 'with-slots', 'with-accessors', 'with-output-to-string',
    'with-standard-io-syntax', 'call-next-method', 'prog1', 'prog2',
  ]);

  const LISP_DEFINERS = /^(def[a-z-]*|define-[a-z-]+)$/;

  const LISP_CONSTANTS = new Set(['t', 'nil']);

  const ZIG_KEYWORDS = new Set([
    'addrspace', 'align', 'allowzero', 'and', 'anyframe', 'anytype', 'asm',
    'break', 'callconv', 'catch', 'comptime', 'const', 'continue', 'defer',
    'else', 'enum', 'errdefer', 'error', 'export', 'extern', 'fn', 'for', 'if',
    'inline', 'noalias', 'noinline', 'nosuspend', 'opaque', 'or', 'orelse',
    'packed', 'pub', 'resume', 'return', 'linksection', 'struct', 'suspend',
    'switch', 'test', 'threadlocal', 'try', 'union', 'unreachable', 'usingnamespace',
    'var', 'volatile', 'while',
  ]);

  const ZIG_CONSTANTS = new Set(['true', 'false', 'null', 'undefined']);

  const ZIG_TYPE = /^(u\d+|i\d+|f16|f32|f64|f80|f128|usize|isize|bool|void|noreturn|type|anyerror|anyopaque|comptime_int|comptime_float|c_int|c_uint|c_long|c_ulong|c_char|[A-Z][A-Za-z0-9_]*)$/;

  function escape(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function span(kind, text) {
    return kind ? '<span class="tok-' + kind + '">' + escape(text) + '</span>' : escape(text);
  }

  function lisp(source) {
    let out = '';
    let index = 0;
    let defining = false;
    const length = source.length;

    while (index < length) {
      const rest = source.slice(index);
      let match;

      if ((match = rest.match(/^;[^\n]*/))) {
        out += span('comment', match[0]);
      } else if ((match = rest.match(/^#\|[\s\S]*?\|#/))) {
        out += span('comment', match[0]);
      } else if ((match = rest.match(/^"(?:\\[\s\S]|[^"\\])*"?/))) {
        out += span('string', match[0]);
      } else if ((match = rest.match(/^#\\(?:[A-Za-z][A-Za-z0-9-]+|[\s\S])/))) {
        out += span('pair', match[0]);
      } else if ((match = rest.match(/^[()]/))) {
        out += span('op', match[0]);
      } else if ((match = rest.match(/^(?:#'|['`]|,@|,)/))) {
        out += span('op', match[0]);
      } else if ((match = rest.match(/^\s+/))) {
        out += escape(match[0]);
        index += match[0].length;
        continue;
      } else if ((match = rest.match(/^[^\s()";'`,]+/))) {
        const word = match[0];
        const lower = word.toLowerCase();
        let kind = null;
        if (defining) {
          kind = 'method';
        } else if (/^[+-]?(\d+\.?\d*(?:[eEdDfF][+-]?\d+)?|\.\d+|\d+\/\d+|#[xXbBoO][0-9a-fA-F]+)$/.test(word)) {
          kind = 'number';
        } else if (word.startsWith(':') || word.startsWith('&')) {
          kind = 'pair';
        } else if (LISP_CONSTANTS.has(lower)) {
          kind = 'pair';
        } else if (LISP_DEFINERS.test(lower) || LISP_KEYWORDS.has(lower)) {
          kind = 'keyword';
        } else if (/^\*.+\*$/.test(word)) {
          kind = 'var';
        }
        defining = LISP_DEFINERS.test(lower);
        out += span(kind, word);
        index += word.length;
        continue;
      } else {
        out += escape(rest[0]);
        index += 1;
        continue;
      }

      if (match[0] !== '(' && match[0] !== "'" && match[0] !== '#\'') defining = false;
      index += match[0].length;
    }
    return out;
  }

  function zig(source) {
    let out = '';
    let index = 0;
    let afterFn = false;

    while (index < source.length) {
      const rest = source.slice(index);
      let match;

      if ((match = rest.match(/^\/\/[^\n]*/))) {
        out += span('comment', match[0]);
      } else if ((match = rest.match(/^"(?:\\.|[^"\\\n])*"?|^'(?:\\.|[^'\\\n])*'/))) {
        out += span('string', match[0]);
      } else if ((match = rest.match(/^\\\\[^\n]*/))) {
        out += span('string', match[0]);
      } else if ((match = rest.match(/^@[A-Za-z_][A-Za-z0-9_]*/))) {
        out += span('builtin', match[0]);
      } else if ((match = rest.match(/^(?:0x[0-9a-fA-F_]+|0b[01_]+|0o[0-7_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)/))) {
        out += span('number', match[0]);
      } else if ((match = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/))) {
        const word = match[0];
        let kind = null;
        if (afterFn) kind = 'method';
        else if (ZIG_KEYWORDS.has(word)) kind = 'keyword';
        else if (ZIG_CONSTANTS.has(word)) kind = 'pair';
        else if (ZIG_TYPE.test(word)) kind = 'type';
        afterFn = word === 'fn';
        out += span(kind, word);
        index += word.length;
        continue;
      } else if ((match = rest.match(/^\s+/))) {
        out += escape(match[0]);
        index += match[0].length;
        continue;
      } else {
        match = [rest[0]];
        out += span(/[{}()[\];,.=+\-*/<>!&|^%?:~]/.test(rest[0]) ? 'op' : null, rest[0]);
      }

      afterFn = false;
      index += match[0].length;
    }
    return out;
  }

  function shell(source) {
    return source.split('\n').map(line => {
      let out = '';
      let index = 0;
      let first = true;

      while (index < line.length) {
        const rest = line.slice(index);
        let match;

        if ((match = rest.match(/^\s+/))) {
          out += escape(match[0]);
        } else if ((match = rest.match(/^#[^\n]*/))) {
          out += span('comment', match[0]);
        } else if ((match = rest.match(/^'[^']*'?|^"(?:\\.|[^"\\])*"?/))) {
          out += span('string', match[0]);
          first = false;
        } else if ((match = rest.match(/^(?:&&|\|\||[|;&<>])/))) {
          out += span('op', match[0]);
          first = true;
        } else if ((match = rest.match(/^[^\s'"|;&<>]+/))) {
          const word = match[0];
          const assignment = first && /^[A-Za-z_][A-Za-z0-9_]*=/.test(word);
          let kind = null;
          if (assignment) kind = 'var';
          else if (first) kind = 'keyword';
          else if (/^--?[A-Za-z]/.test(word)) kind = 'pair';
          out += span(kind, word);
          first = assignment;
        } else {
          match = [rest[0]];
          out += escape(rest[0]);
        }

        index += match[0].length;
      }
      return out;
    }).join('\n');
  }

  function listing(source) {
    return source.split('\n').map(line => {
      const comment = line.indexOf(';');
      const code = comment >= 0 ? line.slice(0, comment) : line;
      const tail = comment >= 0 ? line.slice(comment) : '';

      let out = '';
      let seenMnemonic = false;
      let leading = true;
      code.split(/(\s+|,|\[|\]|!)/).forEach(part => {
        if (!part) return;
        if (/^\s+$/.test(part)) {
          out += part;
          return;
        }
        let kind = null;
        if (leading && /^\d+$/.test(part)) kind = 'op';
        else if (/^[A-Za-z_][\w.]*:$/.test(part)) kind = 'method';
        else if (/^%\d+$/.test(part)) kind = 'var';
        else if (/^#?-?\d+$/.test(part)) kind = 'number';
        else if (/^[,[\]!=:]$/.test(part)) kind = 'op';
        else if (!seenMnemonic && /^[A-Za-z_][\w.]*$/.test(part)) {
          kind = 'keyword';
          seenMnemonic = true;
        }
        leading = false;
        out += span(kind, part);
      });
      return out + (tail ? span('comment', tail) : '');
    }).join('\n');
  }

  function detect(source) {
    const text = source.trim();
    if (/^[(;']/.test(text)) return 'lisp';
    if (/^(zig|zisp|tests\/|git|cd)\b/.test(text)) return 'sh';
    if (/^(var|const|try|defer|pub|fn)\b/.test(text)) return 'zig';
    if (/^[A-Za-z_][\w.]*:\s*(;|$)/m.test(text) || /^\s*\d+\s+[A-Z_]+/.test(text)) return 'listing';
    return null;
  }

  const HIGHLIGHTERS = { lisp: lisp, zig: zig, sh: shell, bash: shell, shell: shell, listing: listing };

  window.zispHighlight = HIGHLIGHTERS;

  function init() {
    document.querySelectorAll('pre > code, .terminal-body > code').forEach(code => {
      if (code.querySelector('span')) return;
      const named = (code.className.match(/language-(\S+)/) || [])[1];
      const language = named || detect(code.textContent);
      const highlight = HIGHLIGHTERS[language];
      if (!highlight) return;
      code.innerHTML = highlight(code.textContent);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
