/**
 * Minimal gitignore-style globs: `*`, `?`, `**`. A trailing `/` matches a whole
 * directory; a pattern without `/` matches at any depth.
 */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}

export function matcher(globs) {
  const res = globs.map((g) => {
    g = g.trim().replace(/^\.?\//, '');
    if (g.endsWith('/')) g += '**';
    if (!g.replace(/\/\*\*$/, '').includes('/')) g = '**/' + g;
    return globToRegExp(g);
  });
  return (relPath) => res.some((r) => r.test(relPath));
}
