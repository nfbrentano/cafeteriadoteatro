/**
 * Motor de Compressão e Otimização Inteligente de Imagens para Web (Admin).
 */
export function formatBytesUtil(bytes, decimals = 1) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

export function dataURLtoBlobUtil(dataurl) {
  if (!dataurl || !dataurl.startsWith('data:')) return null;
  const arr = dataurl.split(',');
  const mime = arr[0].match(/:(.*?);/)[1];
  const bstr = atob(arr[1]);
  let n = bstr.length;
  const u8arr = new Uint8Array(n);
  while (n--) { u8arr[n] = bstr.charCodeAt(n); }
  return new Blob([u8arr], { type: mime });
}

export async function compressImageUtil(file, options = {}) {
  const PRESETS = {
    hero:    { maxWidth: 1600, maxHeight: 1000, quality: 0.78, maxSizeBytes: 130 * 1024, minQuality: 0.55 },
    sobre:   { maxWidth: 800,  maxHeight: 800,  quality: 0.78, maxSizeBytes: 65 * 1024,  minQuality: 0.55 },
    product: { maxWidth: 600,  maxHeight: 600,  quality: 0.78, maxSizeBytes: 42 * 1024,  minQuality: 0.55 },
    banner:  { maxWidth: 1200, maxHeight: 500,  quality: 0.78, maxSizeBytes: 85 * 1024,  minQuality: 0.55 }
  };

  const preset = typeof options === 'string' ? PRESETS[options] : (options.preset ? PRESETS[options.preset] : {});
  const config = {
    maxWidth: 1200,
    maxHeight: 1200,
    quality: 0.78,
    maxSizeBytes: 100 * 1024,
    minQuality: 0.55,
    ...preset,
    ...(typeof options === 'object' ? options : {})
  };

  return new Promise((resolve, reject) => {
    if (!file || !(file instanceof Blob || (typeof file.type === 'string' && file.type.startsWith('image/')))) {
      return reject(new Error('Arquivo não é uma imagem válida'));
    }

    const originalSizeBytes = file.size || 0;
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;

        let targetW = srcW;
        let targetH = srcH;
        if (targetW > config.maxWidth || targetH > config.maxHeight) {
          const ratio = Math.min(config.maxWidth / targetW, config.maxHeight / targetH);
          targetW = Math.round(targetW * ratio);
          targetH = Math.round(targetH * ratio);
        }

        let curCanvas = document.createElement('canvas');
        curCanvas.width = srcW;
        curCanvas.height = srcH;
        curCanvas.getContext('2d').drawImage(img, 0, 0, srcW, srcH);

        let curW = srcW;
        let curH = srcH;

        while (curW * 0.5 > targetW && curH * 0.5 > targetH) {
          const nextW = Math.round(curW * 0.5);
          const nextH = Math.round(curH * 0.5);
          const nextCanvas = document.createElement('canvas');
          nextCanvas.width = nextW;
          nextCanvas.height = nextH;
          const nextCtx = nextCanvas.getContext('2d');
          nextCtx.imageSmoothingEnabled = true;
          nextCtx.imageSmoothingQuality = 'high';
          nextCtx.drawImage(curCanvas, 0, 0, curW, curH, 0, 0, nextW, nextH);
          curCanvas = nextCanvas;
          curW = nextW;
          curH = nextH;
        }

        const finalCanvas = document.createElement('canvas');
        finalCanvas.width = targetW;
        finalCanvas.height = targetH;
        const finalCtx = finalCanvas.getContext('2d');
        finalCtx.imageSmoothingEnabled = true;
        finalCtx.imageSmoothingQuality = 'high';
        finalCtx.drawImage(curCanvas, 0, 0, curW, curH, 0, 0, targetW, targetH);

        let mimeType = 'image/webp';
        const testData = finalCanvas.toDataURL('image/webp', 0.5);
        if (!testData.startsWith('data:image/webp')) {
          mimeType = 'image/jpeg';
        }

        let currentQuality = config.quality;
        let finalDataUrl = finalCanvas.toDataURL(mimeType, currentQuality);
        let finalBlob = dataURLtoBlobUtil(finalDataUrl);

        let iterations = 0;
        while (finalBlob.size > config.maxSizeBytes && currentQuality > config.minQuality && iterations < 5) {
          currentQuality = Math.max(config.minQuality, currentQuality - 0.08);
          finalDataUrl = finalCanvas.toDataURL(mimeType, currentQuality);
          finalBlob = dataURLtoBlobUtil(finalDataUrl);
          iterations++;
        }

        const optimizedSizeBytes = finalBlob.size;
        const savedBytes = Math.max(0, originalSizeBytes - optimizedSizeBytes);
        const savedPercentage = originalSizeBytes > 0
          ? Math.round((savedBytes / originalSizeBytes) * 100)
          : 0;

        const formatLabel = mimeType === 'image/webp' ? 'WebP' : 'JPEG';

        resolve({
          dataUrl: finalDataUrl,
          blob: finalBlob,
          width: targetW,
          height: targetH,
          mimeType,
          format: formatLabel,
          originalSizeBytes,
          optimizedSizeBytes,
          formattedOriginalSize: formatBytesUtil(originalSizeBytes),
          formattedOptimizedSize: formatBytesUtil(optimizedSizeBytes),
          savedPercentage: `-${savedPercentage}%`,
          summaryText: `${formatLabel} • ${targetW}×${targetH}px • ${formatBytesUtil(optimizedSizeBytes)} (${savedPercentage > 0 ? `-${savedPercentage}%` : 'Otimizado'})`
        });
      };
      img.onerror = () => reject(new Error('Erro ao carregar imagem no navegador'));
      img.src = e.target.result;
    };
    reader.onerror = () => reject(new Error('Erro ao ler arquivo de imagem'));
    reader.readAsDataURL(file);
  });
}
