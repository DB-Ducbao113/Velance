// One speculative compressed gallery buffer, independent of renderer boot.
// Never preload details or any model on a direct-gallery visit.
export function shouldSeedEntrance({entrance, hidden=false, connection}={}) {
  return !!entrance && !hidden && !connection?.saveData
    && !['slow-2g','2g'].includes(connection?.effectiveType);
}

export function galleryURL(file, base) {
  return new URL(`./assets/models/gallery/${encodeURIComponent(file)}`, base);
}

async function fetchBuffer(url, signal, fetcher, priority) {
  const response = await fetcher(url, {
    signal, cache:'force-cache', ...(priority ? {priority} : {})
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.arrayBuffer();
}

export function startEntranceSeed({index, url, fetcher=fetch}) {
  const controller = new AbortController();
  let task = fetchBuffer(url, controller.signal, fetcher, 'low');
  // Renderer initialization may take longer than a failed network request.
  // Observe rejection immediately; the consumer owns any retry.
  task.catch(() => {});
  return {
    take(requestedIndex) {
      if (requestedIndex !== index || !task) return null;
      const owned = task;
      task = null; // do not retain a successfully consumed ArrayBuffer
      return owned;
    },
    cancel() {
      task = null;
      controller.abort();
    }
  };
}

// The engine's existing download semaphore wraps this call. It counts the
// adopted speculative request as its first slot before starting prefetchAhead.
export async function acquireGalleryBuffer({seed,index,url,signal,fetcher=fetch}) {
  if(signal.aborted) throw signal.reason;
  const early=seed?.take(index);
  if(early) {
    const abort=()=>seed.cancel();
    signal.addEventListener('abort',abort,{once:true});
    try {
      const buffer=await early;
      if(signal.aborted)throw signal.reason;
      return buffer;
    } catch (error) {
      if(signal.aborted)throw signal.reason;
      // Recover once via the pre-existing normal request path.
    } finally {
      signal.removeEventListener('abort',abort);
    }
  }
  if(signal.aborted)throw signal.reason;
  return fetchBuffer(url,signal,fetcher);
}
