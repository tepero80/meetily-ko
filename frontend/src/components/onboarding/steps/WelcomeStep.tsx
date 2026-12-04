import React from 'react';
import { Lock, Sparkles, Cpu } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { OnboardingContainer } from '../OnboardingContainer';
import { useOnboarding } from '@/contexts/OnboardingContext';

export function WelcomeStep() {
  const { goNext } = useOnboarding();

  const features = [
    {
      icon: Lock,
      title: '녹음과 전사를 내 컴퓨터에서 처리',
    },
    {
      icon: Sparkles,
      title: '회의 요약과 결정 사항 정리',
    },
    {
      icon: Cpu,
      title: '인터넷 없이 음성 전사',
    },
  ];

  return (
    <OnboardingContainer
      title="Meetily에 오신 것을 환영합니다"
      description="Whisper로 이 컴퓨터에서 전사합니다. 회의록은 기존 로그인 상태의 Codex CLI로 작성할 수 있습니다."
      step={1}
      hideProgress={true}
    >
      <div className="flex flex-col items-center space-y-10">
        {/* Divider */}
        <div className="w-16 h-px bg-gray-300" />

        {/* Features Card */}
        <div className="w-full max-w-md bg-white rounded-lg border border-gray-200 shadow-sm p-6 space-y-4">
          {features.map((feature, index) => {
            const Icon = feature.icon;
            return (
              <div key={index} className="flex items-start gap-3">
                <div className="flex-shrink-0 mt-0.5">
                  <div className="w-5 h-5 rounded-full bg-gray-100 flex items-center justify-center">
                    <Icon className="w-3 h-3 text-gray-700" />
                  </div>
                </div>
                <p className="text-sm text-gray-700 leading-relaxed">{feature.title}</p>
              </div>
            );
          })}
        </div>

        {/* CTA Section */}
        <div className="w-full max-w-xs space-y-3">
          <Button
            onClick={goNext}
            className="w-full h-11 bg-gray-900 hover:bg-gray-800 text-white"
          >
            시작하기
          </Button>
          <p className="text-xs text-center text-gray-500">모델 다운로드 시간은 인터넷 연결에 따라 달라집니다.</p>
        </div>
      </div>
    </OnboardingContainer>
  );
}
