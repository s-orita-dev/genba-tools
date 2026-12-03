import { defaultOptions, type OptionValues, type TextTool } from '../tools/types';
import type { GuideExample } from './types';

export interface ExampleResult {
  output: string;
  /** ツールが赤い枠で知らせること。説明文でも結果の下に出す。 */
  warnings: readonly string[];
}

/**
 * 入力例の結果を出す。文字ツールでは実際に動かした結果を使うので、説明とツールの動きが食い違わない。
 * 動かせない例（入力が受け付けられない、結果が空）は、説明文の誤りなのでビルドを止める。
 */
export function exampleOutput(
  slug: string,
  example: GuideExample,
  textTool: TextTool | undefined,
  preset: OptionValues = {},
): ExampleResult {
  if (!textTool) {
    if (example.output === undefined || example.output === '') {
      throw new Error(`${slug} の入力例「${example.title}」に結果（output）がありません`);
    }
    return { output: example.output, warnings: [] };
  }
  const result = textTool.run(example.input, { ...defaultOptions(textTool.options), ...preset, ...example.options });
  if (!result.ok) throw new Error(`${slug} の入力例「${example.title}」を動かせません: ${result.message}`);
  if (result.output === '') throw new Error(`${slug} の入力例「${example.title}」の結果が空です`);
  return { output: result.output, warnings: result.warnings ?? [] };
}
