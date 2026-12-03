// サイト内のリンクを作る。GitHub Pages のようにサブフォルダで公開しても切れないように、
// ビルド時の base（astro.config.mjs）を前に付ける。

/**
 * サイトのルートからの道（'/' や '/tools/xxx/'）を、公開先の base を付けた道にする。
 * base の末尾の / の有無は設定によって変わるので、どちらでも同じ結果になるようにそろえる。
 */
export function sitePath(path: string, base: string = import.meta.env.BASE_URL): string {
  if (!path.startsWith('/')) throw new Error(`sitePath には / で始まる道を渡してください: ${path}`);
  return `${base.replace(/\/+$/, '')}${path}`;
}
