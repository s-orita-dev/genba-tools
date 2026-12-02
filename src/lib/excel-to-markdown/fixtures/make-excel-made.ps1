# テスト用のブック excel-made.xlsx と excel-made.xls を、日本語の Excel で作る。
# 使い方（Excel が入った Windows で）: .\make-excel-made.ps1 <このフォルダの絶対パス>\excel-made
# PowerShell 5.1 は BOM の無い UTF-8 を読み違えるので、このファイルは BOM 付きで保存する。
$ErrorActionPreference = 'Stop'
$out = $args[0]
$x = New-Object -ComObject Excel.Application
$x.Visible = $false
$x.DisplayAlerts = $false
try {
  $wb = $x.Workbooks.Add()
  while ($wb.Worksheets.Count -lt 3) { [void]$wb.Worksheets.Add([Type]::Missing, $wb.Worksheets.Item($wb.Worksheets.Count)) }

  $s1 = $wb.Worksheets.Item(1); $s1.Name = '機能一覧'
  $s1.Range('B2').Value2 = '機能一覧（受注管理）'
  $s1.Range('B2:E2').Merge()
  $s1.Range('B3').Value2 = '分類'; $s1.Range('C3').Value2 = '機能名'; $s1.Range('D3').Value2 = '公開日'; $s1.Range('E3').Value2 = '見積工数'
  $s1.Range('B4').Value2 = '受注'
  $s1.Range('B4:B5').Merge()
  $s1.Range('C4').Value2 = "受注登録`n（画面）"
  $s1.Range('C5').Value2 = '受注検索 | 一覧'
  $s1.Range('D4').Formula = '=DATE(2024,4,1)'
  $s1.Range('D5').Formula = '=DATE(2025,12,24)'
  $s1.Range('D4:D5').NumberFormatLocal = 'yyyy"年"m"月"d"日"'
  $s1.Range('E4').Value2 = 1234.5
  $s1.Range('E5').Value2 = 80
  $s1.Range('E4:E5').NumberFormatLocal = '#,##0.0"人日"'
  $s1.Range('C8').Value2 = '略語'; $s1.Range('D8').Value2 = '意味'
  $s1.Range('C9').Value2 = 'PJ'; $s1.Range('D9').Value2 = 'プロジェクト'

  # 日本語の Excel の組み込みの書式。2024/4/1 13:05:09 を並べる。
  $s2 = $wb.Worksheets.Item(2); $s2.Name = '書式'
  $formats = @('yyyy/m/d', 'yyyy/m/d h:mm', 'yyyy"年"m"月"d"日"', 'yyyy"年"m"月"', 'm"月"d"日"', 'h"時"mm"分"', 'h"時"mm"分"ss"秒"', 'ggge"年"m"月"d"日"', 'ge.m.d')
  $row = 1
  foreach ($f in $formats) {
    $s2.Cells.Item($row, 1).NumberFormatLocal = '@'
    $s2.Cells.Item($row, 1).Value2 = $f
    $s2.Cells.Item($row, 2).Value2 = 45383.5452430556
    $s2.Cells.Item($row, 2).NumberFormatLocal = $f
    $s2.Cells.Item($row, 3).NumberFormatLocal = '@'
    $s2.Cells.Item($row, 3).Value2 = $s2.Cells.Item($row, 2).Text
    $row++
  }

  $s3 = $wb.Worksheets.Item(3); $s3.Name = '作業用'
  $s3.Range('A1').Value2 = 'メモ'; $s3.Range('A2').Value2 = '下書き'
  $s3.Visible = 0

  $wb.SaveAs("$out.xlsx", 51)
  $wb.SaveAs("$out.xls", 56)
  $wb.Close($false)
} finally {
  $x.Quit()
  [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($x)
}
