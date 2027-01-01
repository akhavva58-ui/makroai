'use client';

import { useEffect } from 'react';
import { MotionConfig } from 'framer-motion';

export function PwaRegister({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    const register = () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
        // Silent in restricted/dev contexts
      });
    };

    if (document.readyState === 'complete') {
      register();
    } else {
      window.addEventListener('load', register, { once: true });
      return () => window.removeEventListener('load', register);
    }
  }, []);

  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}
