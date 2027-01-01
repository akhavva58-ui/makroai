export interface SwWorkerLike {
  state: string;
  postMessage: (message: unknown) => void;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

export interface SwRegistrationLike {
  waiting: SwWorkerLike | null;
  installing: SwWorkerLike | null;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener: (type: string, listener: () => void) => void;
}

export interface SwContainerLike {
  controller: unknown;
}

export function attachServiceWorkerUpdateListener(
  registration: SwRegistrationLike,
  container: SwContainerLike,
  onUpdateAvailable: (waitingWorker: SwWorkerLike) => void
): () => void {
  if (registration.waiting && container.controller) {
    onUpdateAvailable(registration.waiting);
  }

  let trackedWorker: SwWorkerLike | null = null;
  let onStateChange: (() => void) | null = null;

  const detachTracked = () => {
    if (trackedWorker && onStateChange) {
      trackedWorker.removeEventListener('statechange', onStateChange);
    }
    trackedWorker = null;
    onStateChange = null;
  };

  const handleUpdateFound = () => {
    detachTracked();
    const installing = registration.installing;
    if (!installing) return;

    trackedWorker = installing;
    onStateChange = () => {
      if (installing.state === 'installed' && container.controller) {
        onUpdateAvailable(registration.waiting ?? installing);
      }
    };
    installing.addEventListener('statechange', onStateChange);
  };

  registration.addEventListener('updatefound', handleUpdateFound);

  return () => {
    registration.removeEventListener('updatefound', handleUpdateFound);
    detachTracked();
  };
}

export function applyServiceWorkerUpdate(
  waitingWorker: Pick<SwWorkerLike, 'postMessage'> | null
): boolean {
  if (!waitingWorker) return false;
  waitingWorker.postMessage({ type: 'SKIP_WAITING' });
  return true;
}
