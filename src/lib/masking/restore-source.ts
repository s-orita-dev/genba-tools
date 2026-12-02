import type { MappingEntry } from './masking';

/** 元に戻すときに使う対応表と、その出どころ。 */
export type RestoreSource =
  | { from: 'copied' | 'saved'; mapping: readonly MappingEntry[] }
  | { from: 'file'; fileName: string; mapping: readonly MappingEntry[] };

export type RestoreEvent =
  /** 伏せる文章・語・種類を変えた。 */
  | { type: 'edited' }
  /** 伏せた結果をコピーした、または対応表を保存した。そのときの対応表を渡す。 */
  | { type: 'copied' | 'saved'; mapping: readonly MappingEntry[] }
  | { type: 'file-loaded'; fileName: string; mapping: readonly MappingEntry[] };

/**
 * 元に戻すときに使う対応表を決める。
 * 番号は出てきた順に振るので、伏せる文章を変えると同じ番号が別の値を指す。
 * AI に渡した結果と合う対応表を使うため、コピーか保存をした時点のものに固定し、編集では変えない。
 */
export function nextRestoreSource(current: RestoreSource | null, event: RestoreEvent): RestoreSource | null {
  switch (event.type) {
    case 'edited':
      return current;
    case 'copied':
    case 'saved':
      return { from: event.type, mapping: event.mapping };
    case 'file-loaded':
      return { from: 'file', fileName: event.fileName, mapping: event.mapping };
  }
}

/** 元に戻す画面に出す、どの対応表を使っているかの知らせ。 */
export function describeRestoreSource(source: RestoreSource | null): string {
  if (!source) {
    return '対応表のファイルを選んでください。この画面で伏せた結果をコピーするか対応表を保存した後なら、選ばなくても戻せます。';
  }
  return `${sourceName(source)}を使います（${source.mapping.length} 件）。別の対応表を使うときは、ファイルを選んでください。`;
}

function sourceName(source: RestoreSource): string {
  switch (source.from) {
    case 'copied':
      return '伏せた結果をコピーしたときの対応表';
    case 'saved':
      return '保存したときの対応表';
    case 'file':
      return `${source.fileName} の対応表`;
  }
}
