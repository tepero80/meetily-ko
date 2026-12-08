import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Button } from '@/components/ui/button';
import { OnboardingContainer } from '../OnboardingContainer';
import { useOnboarding } from '@/contexts/OnboardingContext';
import type { ModelInfo } from '@/lib/whisper';
import { toast } from 'sonner';

const MODEL = 'large-v3-turbo';

export function DownloadProgressStep() {
  const { goNext, completeOnboarding } = useOnboarding();
  const [isMac, setIsMac] = useState(false);
  const [ready, setReady] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const activeDownload = useRef(false);

  const isModelAvailable = async () => {
    await invoke('whisper_init');
    const models = await invoke<ModelInfo[]>('whisper_get_available_models');
    return models.some(model => model.name === MODEL && model.status === 'Available');
  };

  useEffect(() => {
    let mounted = true;
    setIsMac(/Mac/i.test(navigator.platform));
    const listener = listen<{ modelName: string; progress: number }>('model-download-progress', ({ payload }) => {
      if (mounted && payload.modelName === MODEL) setProgress(payload.progress);
    });
    listener.catch(() => {});
    isModelAvailable()
      .then(available => { if (mounted) setReady(available); })
      .catch(() => { if (mounted) setError(true); });
    return () => {
      mounted = false;
      listener.then(unlisten => unlisten(), () => {});
    };
  }, []);

  const download = async () => {
    if (activeDownload.current) return;
    activeDownload.current = true;
    setError(false);
    setProgress(0);
    try {
      await invoke('whisper_init');
      await invoke('whisper_download_model', { modelName: MODEL });
      const available = await isModelAvailable();
      setReady(available);
      setError(!available);
    } catch {
      setError(true);
    } finally {
      activeDownload.current = false;
      setProgress(null);
    }
  };

  const finish = async () => {
    if (!ready || finishing) return;
    if (isMac) {
      goNext();
      return;
    }
    setFinishing(true);
    try {
      await completeOnboarding();
    } catch {
      toast.error('설정을 완료하지 못했습니다. 다시 시도하세요.');
    } finally {
      setFinishing(false);
    }
  };

  return (
    <OnboardingContainer
      title="한국어 음성 전사 준비"
      description="Whisper 모델을 다운로드하면 이 PC에서 한국어 전사를 실행할 수 있습니다."
      step={3}
      totalSteps={isMac ? 4 : 3}
    >
      <p>전사 모델 {MODEL}</p>
      {progress !== null && (
        <progress className="w-full" value={progress} max={100} aria-label="모델 다운로드 진행률" />
      )}
      {error && <p role="alert">모델을 다운로드하지 못했습니다. 인터넷 연결과 디스크 공간을 확인한 뒤 다시 시도하세요.</p>}
      {ready && <p role="status">전사 모델 준비가 완료되었습니다.</p>}
      <p>회의록을 작성하려면 Meetily KO를 실행하는 사용자 계정에서 Codex CLI에 로그인하세요.</p>
      {!ready && (
        <Button onClick={download} disabled={progress !== null}>
          {progress !== null ? '다운로드 중…' : error ? '다시 다운로드' : '모델 다운로드'}
        </Button>
      )}
      <Button onClick={finish} disabled={!ready || finishing}>
        {finishing ? '설정하는 중…' : isMac ? '권한 설정' : '설정 완료'}
      </Button>
    </OnboardingContainer>
  );
}
