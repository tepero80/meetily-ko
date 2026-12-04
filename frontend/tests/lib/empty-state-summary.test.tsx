import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { EmptyStateSummary } from '../../src/components/EmptyStateSummary';

describe('empty summary state', () => {
  test('keeps the write button disabled while the transcript is still being saved', () => {
    const html = renderToStaticMarkup(
      <EmptyStateSummary hasModel transcriptReady={false} onGenerate={() => {}} />,
    );

    expect(html).toMatch(/<button[^>]*\bdisabled\b/);
    expect(html).toContain('전사 저장이 끝나면 작성할 수 있습니다');
  });

  test('renders a persistent retryable error', () => {
    const html = renderToStaticMarkup(
      <EmptyStateSummary
        error="Summary request failed"
        hasModel
        onGenerate={() => {}}
      />,
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('Summary request failed');
    expect(html).toContain('회의록 다시 작성');
  });

  test('labels starting and in-progress summary actions in Korean', () => {
    const run = () => {};
    expect(renderToStaticMarkup(<EmptyStateSummary hasModel onGenerate={run} />))
      .toContain('회의록 작성');
    expect(renderToStaticMarkup(<EmptyStateSummary hasModel isGenerating onGenerate={run} />))
      .toContain('회의록 작성 중…');
  });
});
