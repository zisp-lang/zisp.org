#!/usr/bin/env raku
use v6.d;

# Walk the built site and report internal links whose target page or anchor
# does not exist.
#
#   raku bin/check-links.raku

sub ids-of(Str $html --> Set) {
  $html.match(/ 'id="' $<id>=[ <-["]>* ] '"' /, :g).map({ ~.<id> }).Set;
}

# Code samples print markup of their own, so an href inside one is illustration
# rather than navigation.
sub without-code(Str $html --> Str) {
  $html.subst(/ '<pre' .*? '</pre>' /, '', :g).subst(/ '<code' .*? '</code>' /, '', :g);
}

sub html-under(IO::Path $dir --> Seq) {
  gather for $dir.dir -> $entry {
    if $entry.d {
      .take for html-under($entry);
    }
    elsif $entry.extension eq 'html' {
      $entry.take;
    }
  }
}

sub page-for(IO::Path $root, Str $path --> IO::Path) {
  my $clean = $path.subst(/ ^ '/' /, '');
  $clean = 'index' unless $clean.chars;

  my $file = $root.add($clean);
  return $file if $file.f;

  my $direct = $root.add("$clean.html");
  return $direct if $direct.e;

  $root.add($clean).add('index.html');
}

sub MAIN(Str :$out = 'public') {
  my $root = $out.IO;

  die "no build output at $out" unless $root.d;

  my @html = html-under($root);
  my %ids;
  my @broken;

  %ids{ .relative($root) } = ids-of(.slurp) for @html;

  for @html -> $file {
    my $source = $file.relative($root);

    for without-code($file.slurp).match(/ 'href="' $<href>=[ <-["]>* ] '"' /, :g) -> $match {
      my $href = ~$match<href>;

      next unless $href.starts-with('/') || $href.starts-with('#');

      my ($path, $anchor) = $href.split('#', 2);

      my $target = $path.chars ?? page-for($root, $path) !! $file;

      unless $target.e {
        @broken.push("$source -> $href (no such page)");

        next;
      }

      next without $anchor;
      next unless $anchor.chars;

      @broken.push("$source -> $href (no such anchor)")
        unless %ids{ $target.relative($root) }{$anchor};
    }
  }

  if @broken {
    .say for @broken.unique.sort;

    say "\n{ @broken.unique.elems } broken links";

    exit 1;
  }

  say "checked { @html.elems } pages, no broken links";
}
