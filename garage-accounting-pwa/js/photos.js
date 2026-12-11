const MAX_SIDE = 1400;
const QUALITY = 0.78;
export const MAX_EXTRA_PHOTOS = 6;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Не удалось прочитать изображение'));
    };
    img.src = url;
  });
}

/**
 * Сжимает выбранное фото в JPEG, чтобы база и авто-копии не разрастались.
 * Поворачивает по EXIF там, где браузер это умеет (createImageBitmap).
 */
export async function compressImage(file, maxSide = MAX_SIDE, quality = QUALITY) {
  return resizeImage(file, maxSide, quality);
}

export async function makeThumbnail(file, maxSide = 320, quality = 0.72) {
  return resizeImage(file, maxSide, quality);
}

async function resizeImage(file, maxSide, quality) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw new Error('Выберите файл изображения');
  }
  let source;
  let width;
  let height;
  try {
    source = await createImageBitmap(file, { imageOrientation: 'from-image' });
    width = source.width;
    height = source.height;
  } catch (_) {
    source = await loadImage(file);
    width = source.naturalWidth || source.width;
    height = source.naturalHeight || source.height;
  }
  if (!width || !height) throw new Error('Не удалось определить размер изображения');

  const scale = Math.min(1, maxSide / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  if (source && typeof source.close === 'function') source.close();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new Error('Не удалось сжать изображение');
  return blob;
}
