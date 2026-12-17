# zisp.org

The website for [zisp](https://github.com/zisp-lang/zisp), built with
[Blogin](https://blogin.dev/).

## Development

```sh
blogin serve
```

## Checks

```sh
blogin build && node bin/check-examples.mjs   # run every home page example
node bin/check-repl.mjs https://zisp.org/repl # drive the hosted REPL
raku bin/check-links.raku                     # internal links in public/
```

## ansi-test results

`bin/ansi-results.sh <dir>` writes `data/ansi.json`, which the home page's
table reads, from the `ansi-results` artifact of a zisp CI run.
