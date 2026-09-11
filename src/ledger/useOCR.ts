import { useState, useRef, useCallback } from 'react';
import { createWorker } from 'tesseract.js';

interface UseOCRReturn {
  /** 是否正在识别 */
  recognizing: boolean;
  /** 识别进度 0-1 */
  progress: number;
  /** 识别出的文字 */
  text: string;
  /** 开始识别 */
  recognize: (imageDataUrl: string) => Promise<string>;
  /** 清空结果 */
  reset: () => void;
}

export function useOCR(): UseOCRReturn {
  const [recognizing, setRecognizing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [text, setText] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  const recognize = useCallback(async (imageDataUrl: string): Promise<string> => {
    if (abortRef.current) abortRef.current.abort();
    abortRef.current = new AbortController();
    const signal = abortRef.current.signal;

    setRecognizing(true);
    setProgress(0);
    setText('');

    try {
      const worker = await createWorker('chi_sim+eng', 1, {
        logger: m => {
          if (signal.aborted) return;
          if (m.status === 'recognizing text') {
            setProgress(m.progress || 0);
          }
        },
        errorHandler: e => {
          console.error('Tesseract error:', e);
        },
      });

      if (signal.aborted) {
        await worker.terminate();
        throw new Error('已取消');
      }

      const ret = await worker.recognize(imageDataUrl);
      await worker.terminate();

      const result = (ret.data.text || '').replace(/\s+/g, ' ').trim();
      if (!signal.aborted) {
        setText(result);
        setProgress(1);
      }
      return result;
    } catch (e: any) {
      if (!signal.aborted) {
        setProgress(0);
      }
      throw e;
    } finally {
      if (!signal.aborted) {
        setRecognizing(false);
      }
    }
  }, []);

  const reset = useCallback(() => {
    if (abortRef.current) abortRef.current.abort();
    setRecognizing(false);
    setProgress(0);
    setText('');
  }, []);

  return { recognizing, progress, text, recognize, reset };
}
