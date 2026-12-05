'use client';

import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Loader2, FolderOpen, Database, CheckCircle2, XCircle } from 'lucide-react';

interface LegacyDatabaseImportProps {
  isOpen: boolean;
  onComplete: () => void;
}

type ImportState = 'idle' | 'selecting' | 'detecting' | 'importing' | 'success' | 'error';

export function LegacyDatabaseImport({ isOpen, onComplete }: LegacyDatabaseImportProps) {
  const [importState, setImportState] = useState<ImportState>('idle');
  const [detectedPath, setDetectedPath] = useState<string | null>(null);
  const [recordingsRoot, setRecordingsRoot] = useState<string | null>(null);
  const [allowMissingRecordings, setAllowMissingRecordings] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>('');

  const handleBrowse = async () => {
    try {
      setImportState('selecting');
      setErrorMessage('');

      // Open file picker
      const selectedPath = await invoke<string | null>('select_legacy_database_path');

      if (!selectedPath) {
        setImportState('idle');
        return;
      }

      setImportState('detecting');

      // Detect database from selected path
      const dbPath = await invoke<string | null>('detect_legacy_database', {
        selectedPath,
      });

      if (dbPath) {
        setDetectedPath(dbPath);
        setRecordingsRoot(null);
        setAllowMissingRecordings(false);
        setImportState('idle');
      } else {
        setErrorMessage('데이터베이스를 찾지 못했습니다. 이전 Meetily의 meeting_minutes.sqlite 복사본을 선택하세요.');
        setDetectedPath(null);
        setImportState('error');
        setTimeout(() => setImportState('idle'), 3000);
      }
    } catch (error) {
      console.error('Error browsing for database:', error);
      setErrorMessage('데이터베이스를 찾지 못했습니다. 파일 접근 권한을 확인하세요.');
      setImportState('error');
      setTimeout(() => setImportState('idle'), 3000);
    }
  };

  const handleBrowseRecordings = async () => {
    setErrorMessage('');
    setImportState('selecting');
    try {
      const path = await invoke<string | null>('select_legacy_database_path', { recordings: true });
      if (path) setRecordingsRoot(path);
      setImportState('idle');
    } catch (error) {
      console.error('Error selecting recordings folder:', error);
      setErrorMessage('녹음 폴더를 선택하지 못했습니다. 접근 권한을 확인하세요.');
      setImportState('error');
    }
  };

  const handleImport = async () => {
    if (!detectedPath) return;

    try {
      setImportState('importing');
      setErrorMessage('');

      await invoke('import_and_initialize_database', {
        legacyDbPath: detectedPath,
        recordingsRoot,
        allowMissingRecordings,
      });

      setImportState('success');
      toast.success('데이터베이스를 가져왔습니다. 앱을 다시 여는 중…');

      // Wait 1 second for user to see success, then reload window to refresh all data
      onComplete();
    } catch (error) {
      console.error('Error importing database:', error);
      setErrorMessage(typeof error === 'string' ? error : '가져오지 못했습니다. 파일과 녹음 폴더를 확인하세요.');
      setImportState('error');
    }
  };

  const handleStartFresh = async () => {
    try {
      setImportState('importing');

      await invoke('initialize_fresh_database');

      setImportState('success');
      toast.success('데이터베이스 준비가 끝났습니다. 앱을 여는 중…');

      // Wait 1 second for user to see success, then reload window to start fresh
      onComplete();
    } catch (error) {
      console.error('Error initializing database:', error);
      setErrorMessage('데이터베이스를 초기화하지 못했습니다. 저장 공간과 접근 권한을 확인하세요.');
      setImportState('error');
    }
  };

  const isLoading = ['selecting', 'detecting', 'importing', 'success'].includes(importState);
  const canImport = detectedPath && !isLoading;
  const isCommunityProfile = detectedPath?.toLowerCase().endsWith('.sqlite');

  return (
    <Dialog open={isOpen} onOpenChange={() => {}}>
      <DialogContent className="sm:max-w-[600px]" onPointerDownOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="text-2xl">Meetily에 오신 것을 환영합니다</DialogTitle>
          <DialogDescription className="text-base pt-2">
            이전 Meetily 데이터가 있습니까?
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6 py-4">
          {/* Browse Section */}
          <div className="space-y-3">
            <p className="text-sm text-gray-600">
              이전 Meetily를 종료한 뒤 만든 데이터베이스 복사본을 선택하세요. 녹음이 따로 있으면 녹음 폴더도 지정하세요.
            </p>

            <button
              onClick={handleBrowse}
              disabled={isLoading}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:bg-gray-400 disabled:cursor-not-allowed transition-colors"
            >
              {importState === 'selecting' || importState === 'detecting' ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  <span>{importState === 'selecting' ? '경로를 선택하는 중…' : '데이터베이스를 찾는 중…'}</span>
                </>
              ) : (
                <>
                  <FolderOpen className="h-5 w-5" />
                  <span>데이터베이스 찾아보기</span>
                </>
              )}
            </button>
            {isCommunityProfile && (
              <>
                <button type="button" onClick={handleBrowseRecordings} disabled={isLoading}
                  className="w-full rounded-lg border px-4 py-3 text-left disabled:opacity-50">
                  <span>녹음 폴더 선택</span>
                  {recordingsRoot && <span className="block break-all text-xs">{recordingsRoot}</span>}
                </button>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={allowMissingRecordings}
                    disabled={isLoading}
                    aria-describedby="missing-recordings-description"
                    onChange={(event) => setAllowMissingRecordings(event.target.checked)}
                  />
                  <span>녹음을 찾을 수 없는 회의는 전사와 회의록만 가져오기</span>
                </label>
                <p id="missing-recordings-description" className="text-xs text-gray-600">
                  해당 회의의 메모도 가져옵니다. 녹음이 없으면 다시 듣기는 사용할 수 없습니다.
                </p>
              </>
            )}
          </div>

          {/* Detection Result */}
          {detectedPath && (
            <div className="p-3 bg-green-50 border border-green-200 rounded-lg">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="h-5 w-5 text-green-600 mt-0.5 flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-green-800">데이터베이스를 찾았습니다.</p>
                  <p className="text-xs text-green-700 mt-1 break-all">{detectedPath}</p>
                </div>
              </div>
            </div>
          )}

          {/* Error Message */}
          {importState === 'error' && errorMessage && (
            <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-lg">
              <div className="flex items-start gap-2">
                <XCircle className="h-5 w-5 text-red-600 mt-0.5 flex-shrink-0" />
                <div className="flex-1">
                  <p className="text-sm text-red-800">{errorMessage}</p>
                </div>
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-col gap-3 pt-2">
            <button
              onClick={handleImport}
              disabled={!canImport || isLoading}
              className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:bg-gray-300 disabled:cursor-not-allowed transition-colors"
            >
              {importState === 'importing' ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  <span>가져오는 중…</span>
                </>
              ) : importState === 'success' ? (
                <>
                  <CheckCircle2 className="h-5 w-5" />
                  <span>완료했습니다</span>
                </>
              ) : (
                <>
                  <Database className="h-5 w-5" />
                  <span>데이터베이스 가져오기</span>
                </>
              )}
            </button>

            <div className="relative">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-gray-300"></div>
              </div>
              <div className="relative flex justify-center text-sm">
                <span className="px-2 bg-white text-gray-500">또는</span>
              </div>
            </div>

            <button
              onClick={handleStartFresh}
              disabled={isLoading}
              className="w-full px-4 py-3 border-2 border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 disabled:bg-gray-100 disabled:cursor-not-allowed transition-colors"
            >
              새로 시작
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
