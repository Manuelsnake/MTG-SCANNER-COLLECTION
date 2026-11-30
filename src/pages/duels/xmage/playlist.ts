export type LocalTrack = { id: string; file: File };

async function openPlaylist() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("manateca-duels-playlist", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("playlist");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function readPlaylist(): Promise<LocalTrack[]> {
  const db = await openPlaylist();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction("playlist").objectStore("playlist").get("local");
      request.onsuccess = () => resolve(request.result ?? []);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

export async function writePlaylist(tracks: LocalTrack[]) {
  const db = await openPlaylist();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("playlist", "readwrite");
      transaction.objectStore("playlist").put(tracks, "local");
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}
