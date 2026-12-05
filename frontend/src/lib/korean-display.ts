const languageNames = new Intl.DisplayNames(['ko-KR'], { type: 'language' });

export function koreanLanguageName(code: string, fallback: string): string {
  if (code === 'auto') return '언어 자동 감지';
  if (code === 'auto-translate') return '언어 자동 감지 후 영어로 번역';
  if (code === 'zh-tw') return '중국어 번체';
  return languageNames.of(code) ?? fallback;
}
