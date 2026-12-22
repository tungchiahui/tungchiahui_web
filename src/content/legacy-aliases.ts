type ContentAlias = Readonly<{ aliasPath: string; canonicalRoute: string }>

// Commit range 27fe5af4b0..9af6ccc1c9 in tungchiahui_content. Only exact renames.
const cppRoot = '/wiki/2023-10-05-cplusplus-jiao-xue/'
const cppChapterRenames = [
  ['1150-static-guan-jian-zi', '1320-0100-static-guan-jian-zi'],
  ['1170-extern-yu-lian-jie-shu-xing', '1320-0200-extern-yu-lian-jie-shu-xing'],
  ['1250-const-yu-volatile', '1320-0300-const-yu-volatile'],
  ['1320-inline-yu-dan-yi-ding-yi-gui-ze', '1320-0400-inline-yu-dan-yi-ding-yi-gui-ze'],
  ['1700-mu-ban', '1700-0100-mu-ban'],
  ['2000-0100-auto', '2000-0100-0100-auto'],
  ['2000-0130-decltype', '2000-0100-0200-decltype'],
  ['2000-0160-wei-zhi-fan-hui-lei-xing', '2000-0100-0300-wei-zhi-fan-hui-lei-xing'],
  ['2000-0200-nullptr', '2000-0100-0400-nullptr'],
  ['2000-0300-using', '2000-0100-0500-using'],
  ['2000-0400-enum-class', '2000-0100-0600-enum-class'],
  ['2000-0500-fan-wei-for-xun-huan', '2000-0200-0100-fan-wei-for-xun-huan'],
  ['2000-0600-jie-gou-hua-bang-ding', '2000-0200-0200-jie-gou-hua-bang-ding'],
  ['2000-0650-shu-xing-shuo-ming-fu', '2000-0200-0300-shu-xing-shuo-ming-fu'],
  ['2000-0700-constexpr', '2000-0300-0100-constexpr'],
  ['2000-0730-type-traits', '2000-0300-0200-type-traits'],
  ['2000-0760-if-constexpr', '2000-0300-0300-if-constexpr'],
  ['2000-0800-raii', '2000-0400-0100-raii'],
  [
    '2000-0850-dui-xiang-gou-zao-yu-te-shu-cheng-yuan-han-shu',
    '2000-0400-0200-dui-xiang-gou-zao-yu-te-shu-cheng-yuan-han-shu',
  ],
  ['2000-0900-zhi-neng-zhi-zhen', '2000-0400-0300-zhi-neng-zhi-zhen'],
  [
    '2000-1000-you-zhi-yin-yong-he-yi-dong-yu-yi',
    '2000-0500-0100-you-zhi-yin-yong-he-yi-dong-yu-yi',
  ],
  ['2000-1030-zhi-lei-bie-yu-yin-yong-zhe-die', '2000-0500-0200-zhi-lei-bie-yu-yin-yong-zhe-die'],
  ['2000-1060-wan-mei-zhuan-fa', '2000-0500-0300-wan-mei-zhuan-fa'],
  [
    '2000-1070-ke-bian-can-shu-mu-ban-yu-zhe-die-biao-da-shi',
    '2000-0600-0100-ke-bian-can-shu-mu-ban-yu-zhe-die-biao-da-shi',
  ],
  ['2000-1075-sfinae', '2000-0600-0200-sfinae'],
  ['2000-1080-concepts-yu-requires', '2000-0600-0300-concepts-yu-requires'],
  ['2000-1090-lei-mu-ban-can-shu-tui-dao', '2000-0600-0400-lei-mu-ban-can-shu-tui-dao'],
  ['2000-1100-lambda-biao-da-shi', '2000-0700-0100-lambda-biao-da-shi'],
  ['2000-1200-std-function', '2000-0700-0200-std-function'],
  ['2000-1300-std-bind', '2000-0700-0300-std-bind'],
  ['2000-1350-std-invoke-apply', '2000-0700-0400-std-invoke-apply'],
  ['2000-1400-std-optional', '2000-0800-0100-std-optional'],
  ['2000-1420-std-error-code', '2000-0800-0200-std-error-code'],
  ['2000-1450-std-expected', '2000-0800-0300-std-expected'],
  ['2000-1500-std-variant', '2000-0800-0400-std-variant'],
  ['2000-1550-std-string-view', '2000-0900-0100-std-string-view'],
  ['2000-1600-std-span', '2000-0900-0200-std-span'],
  ['2000-1630-er-jin-zhi-shu-ju-chu-li', '2000-0900-0300-er-jin-zhi-shu-ju-chu-li'],
  [
    '2000-1640-nei-cun-dui-qi-yu-dui-xiang-sheng-ming-zhou-qi',
    '2000-0900-0400-nei-cun-dui-qi-yu-dui-xiang-sheng-ming-zhou-qi',
  ],
  [
    '2000-1650-gu-ding-rong-liang-cun-chu-yu-lei-xing-ca-chu',
    '2000-0900-0500-gu-ding-rong-liang-cun-chu-yu-lei-xing-ca-chu',
  ],
  ['2000-1660-ranges-yu-views', '2000-1000-0100-ranges-yu-views'],
  [
    '2000-1680-shu-zhi-gong-ju-yu-an-quan-zhuan-huan',
    '2000-1000-0200-shu-zhi-gong-ju-yu-an-quan-zhuan-huan',
  ],
  ['2000-1700-std-format-print', '2000-1100-0100-std-format-print'],
  ['2000-1800-std-chrono', '2000-1100-0200-std-chrono'],
  ['2000-2000-std-filesystem', '2000-1100-0300-std-filesystem'],
  ['2000-2100-modules-jian-jie', '2000-1200-0100-modules-jian-jie'],
] as const

// Resolve chains once so both Content Sync and traffic use the final document.
export function resolveContentAliases(entries: readonly ContentAlias[]) {
  const targets = new Map(
    entries.map(({ aliasPath, canonicalRoute }) => [aliasPath, canonicalRoute]),
  )
  if (targets.size !== entries.length) throw new Error('Duplicate content alias')
  return Object.freeze(
    entries.map(({ aliasPath, canonicalRoute }) => {
      const seen = new Set([aliasPath])
      let target = canonicalRoute
      while (targets.has(target)) {
        if (seen.has(target)) throw new Error(`Cyclic content alias: ${aliasPath}`)
        seen.add(target)
        target = targets.get(target) ?? target
      }
      return { aliasPath, canonicalRoute: target }
    }),
  )
}

export const legacyContentAliases = resolveContentAliases([
  {
    aliasPath: '/blog/newblogenable!',
    canonicalRoute: '/blog/2026-01-06-xin-bo-ke-qi-yong',
  },
  {
    aliasPath: '/blog/w311mi_ax300',
    canonicalRoute: '/blog/2026-01-14-w311mi-ax300-qu-dong',
  },
  {
    aliasPath: '/blog/newtodolist',
    canonicalRoute: '/blog/2026-02-09-xin-de-todolist-jie-mian',
  },
  {
    aliasPath: '/blog/vscode-taskbar-codex-fix',
    canonicalRoute: '/blog/2026-07-21-vscode-ren-wu-lan-qi-dong-codex-cha-jian-da-bu-kai',
  },
  {
    aliasPath: '/wiki/arm-keil-mdk6-tutorial',
    canonicalRoute: '/wiki/2024-01-21-arm-keil-mdk6-jiao-cheng',
  },
  {
    aliasPath: '/wiki/flutter-tutorial',
    canonicalRoute: '/wiki/2026-02-16-flutter-jiao-cheng',
  },
  {
    aliasPath: '/wiki/docker-tutorial',
    canonicalRoute: '/wiki/2024-10-03-docker-jiao-cheng',
  },
  {
    aliasPath: '/wiki/linux-tutorial',
    canonicalRoute: '/wiki/2024-03-30-linux-jiao-cheng',
  },
  {
    aliasPath: '/wiki/jekyll-framework',
    canonicalRoute: '/wiki/2025-07-01-jekyll-jing-tai-wang-zhan-kuang-jia',
  },
  {
    aliasPath: '/wiki/linux-stm32-cmake-vscode',
    canonicalRoute: '/wiki/2025-07-18-linux-stm32-cmake-vscode-huan-jing-da-jian',
  },
  {
    aliasPath: '/wiki/roboengineer_plan',
    canonicalRoute: '/wiki/2023-09-29-ji-qi-ren-gong-cheng-shi-cheng-zhang-ji-hua',
  },
  ...cppChapterRenames.map(([from, to]) => ({
    aliasPath: cppRoot + from,
    canonicalRoute: cppRoot + to,
  })),
])

export function legacyAliasApprovalReference(path: string) {
  return path.startsWith(cppRoot)
    ? 'Owner-approved C++ chapter renames 27fe5af4b0..9af6ccc1c9'
    : 'Phase 0 O-007 + Phase 18 final Legacy route delta'
}
