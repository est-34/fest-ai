"use client";

import { useCallback, useEffect } from "react";

export function useSpeechOutput(text: string | undefined, { enabled, bcp47 }: { enabled: boolean; bcp47: string }) {
  const speak = useCallback(() => {
    const speech = window.speechSynthesis;
    if (!enabled || !text || !speech) return;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = bcp47;
    speech.cancel();
    speech.resume();
    speech.speak(utterance);
  }, [text, enabled, bcp47]);

  useEffect(() => {
    if (!enabled || !text) return;
    const timer = window.setTimeout(speak, 0);
    return () => {
      window.clearTimeout(timer);
      window.speechSynthesis?.cancel();
    };
  }, [enabled, text, speak]);

  return speak;
}
