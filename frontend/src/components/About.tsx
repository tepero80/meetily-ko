import { useEffect, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import Image from 'next/image';
import AnalyticsConsentSwitch from './AnalyticsConsentSwitch';

export function About() {
  const [currentVersion, setCurrentVersion] = useState<string>();

  useEffect(() => {
    getVersion().then(setCurrentVersion).catch(console.error);
  }, []);

  return (
    <div className="space-y-4 p-4">
      <div className="space-y-2 text-center">
        <Image src="/icon_128x128.png" alt="Meetily 로고" width={64} height={64} className="mx-auto" />
        <h2 className="text-lg font-semibold">Meetily KO</h2>
        {currentVersion && <p className="text-sm text-gray-600">버전 {currentVersion}</p>}
        <p className="text-sm text-gray-600">
          한국어 회의를 녹음하고 이 컴퓨터에서 전사합니다. 회의록 작성을 요청하면
          설정한 요약 제공자에게 전사문을 보냅니다.
        </p>
      </div>
      <p className="text-sm text-gray-600">원본 Meetily 개발사 Zackriya Solutions</p>
      <AnalyticsConsentSwitch />
    </div>
  );
}
