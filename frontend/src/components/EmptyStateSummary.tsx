'use client';

import { motion } from 'framer-motion';
import { FileQuestion, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';

interface EmptyStateSummaryProps {
  onGenerate: () => void;
  hasModel: boolean;
  transcriptReady?: boolean;
  isGenerating?: boolean;
  error?: string | null;
}

export function EmptyStateSummary({
  onGenerate,
  hasModel,
  transcriptReady = true,
  isGenerating = false,
  error = null,
}: EmptyStateSummaryProps) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.3, ease: 'easeOut' }}
      className="flex flex-col items-center justify-center h-full p-8 text-center"
    >
      <FileQuestion className="w-16 h-16 text-gray-300 mb-4" />
      <h3 className="text-lg font-semibold text-gray-900 mb-2">
        아직 작성된 회의록이 없습니다
      </h3>
      <p className="text-sm text-gray-500 mb-6 max-w-md">
        회의 전사문에서 핵심 내용과 결정 사항, 할 일을 정리합니다.
      </p>

      {error && (
        <p role="alert" className="mb-4 max-w-md rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <div>
              <Button
                onClick={onGenerate}
                disabled={!hasModel || !transcriptReady || isGenerating}
                className="gap-2"
              >
                <Sparkles className="w-4 h-4" />
                {isGenerating ? '회의록 작성 중…' : error ? '회의록 다시 작성' : '회의록 작성'}
              </Button>
            </div>
          </TooltipTrigger>
          {!hasModel && (
            <TooltipContent>
              <p>설정에서 회의록 모델을 선택하세요</p>
            </TooltipContent>
          )}
        </Tooltip>
      </TooltipProvider>

      {!transcriptReady && (
        <p className="text-xs text-gray-600 mt-3">전사 저장이 끝나면 작성할 수 있습니다</p>
      )}

      {!hasModel && (
        <p className="text-xs text-amber-600 mt-3">
          설정에서 회의록 모델을 선택하세요
        </p>
      )}
    </motion.div>
  );
}
