self.onmessage = async (e: MessageEvent) => {
  const { url, id } = e.data;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    // Just the act of creating bitmap decodes the image data in most browsers
    bitmap.close();
    // @ts-ignore
    self.postMessage({ id, success: true });
  } catch (err) {
    // @ts-ignore
    self.postMessage({ id, success: false, error: String(err) });
  }
};
