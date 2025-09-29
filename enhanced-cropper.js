// enhanced-cropper.js
// SmartCrop Pro - hardened crop logic (bounds clamp, head guard, arms padding, bench guard)
// Node.js 18.x

const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
const { RekognitionClient, DetectFacesCommand, DetectLabelsCommand } = require('@aws-sdk/client-rekognition');
const sharp = require('sharp');

// IMPORTANT: rkoriginals bucket is in eu-west-2. We call S3/Rekognition in that region.
const s3Client = new S3Client({ region: 'eu-west-2' });
const rekognitionClient = new RekognitionClient({ region: 'eu-west-2' });

// Tunables (safe defaults)
const DEFAULT_HEAD_MARGIN_PERCENT = 8;                 // stricter than 6% to avoid head cut-offs
const MIN_HORIZONTAL_MARGIN_PCT_OF_IMG_WIDTH = 0.08;   // preserve arms: at least 8% of image width on each side
const SHOULDER_EXTENSION_MULTIPLIER = 1.0;             // extend shoulders by 100% of face width per side (aggressive to preserve arms)
const BENCH_BOTTOM_PADDING_PX = 20;                    // pad above bench
const MAX_CROP_RATIO = 0.95;                           // avoid cropping too close to full image (still allow)
const LABEL_MIN_CONFIDENCE = 70;

async function getImageBufferAndDims(bucket, key) {
  const res = await s3Client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  const buffer = Buffer.from(await res.Body.transformToByteArray());
  const meta = await sharp(buffer).metadata();
  if (!meta.width || !meta.height) {
    throw new Error('Invalid image dimensions');
  }
  return { buffer, width: meta.width, height: meta.height };
}

async function detectFaces(buffer) {
  const resp = await rekognitionClient.send(new DetectFacesCommand({
    Image: { Bytes: buffer },
    Attributes: ['DEFAULT']
  }));
  return resp.FaceDetails || [];
}

async function detectLabels(buffer) {
  const resp = await rekognitionClient.send(new DetectLabelsCommand({
    Image: { Bytes: buffer },
    MaxLabels: 20,
    MinConfidence: LABEL_MIN_CONFIDENCE
  }));
  return resp.Labels || [];
}

// Estimate a person silhouette per face (head + shoulders + body extension), in pixels
function estimateSilhouetteFromFace(face, imgW, imgH) {
  const bb = face.BoundingBox; // normalized
  const faceX = Math.floor(bb.Left * imgW);
  const faceY = Math.floor(bb.Top * imgH);
  const faceW = Math.floor(bb.Width * imgW);
  const faceH = Math.floor(bb.Height * imgH);

  // Hair buffer above head: 25% of face height
  const hair = Math.floor(0.25 * faceH);
  const headTop = Math.max(0, faceY - hair);

  // Shoulders: extend strongly to preserve arms
  const shoulderExt = Math.max(
    Math.floor(SHOULDER_EXTENSION_MULTIPLIER * faceW),
    Math.floor(MIN_HORIZONTAL_MARGIN_PCT_OF_IMG_WIDTH * imgW)
  );
  const left = Math.max(0, faceX - shoulderExt);
  const right = Math.min(imgW, faceX + faceW + shoulderExt);

  // Body extension: 3x face height (standing), clamp to image bottom
  const bodyExt = Math.floor(3.0 * faceH);
  const bottom = Math.min(imgH, faceY + faceH + bodyExt);

  return {
    left,
    top: headTop,
    right,
    bottom,
    face: { x: faceX, y: faceY, w: faceW, h: faceH }
  };
}

function unionSilhouettes(silhouettes, imgW, imgH) {
  if (!silhouettes.length) {
    return { left: 0, top: 0, right: imgW, bottom: imgH };
  }
  let left = imgW, top = imgH, right = 0, bottom = 0;
  for (const s of silhouettes) {
    left = Math.min(left, s.left);
    top = Math.min(top, s.top);
    right = Math.max(right, s.right);
    bottom = Math.max(bottom, s.bottom);
  }
  // clamp
  left = Math.max(0, left);
  top = Math.max(0, top);
  right = Math.min(imgW, right);
  bottom = Math.min(imgH, bottom);
  return { left, top, right, bottom };
}

function getTallestHeadTopPx(faces, imgH) {
  if (!faces.length) return null;
  // Use minimum Top (normalized) as tallest (closest to top of image)
  let minTop = Number.POSITIVE_INFINITY;
  for (const face of faces) {
    const t = face.BoundingBox.Top;
    if (typeof t === 'number' && t < minTop) minTop = t;
  }
  return Math.floor(minTop * imgH);
}

function findBenchTopPx(labels, imgH) {
  let benchTopPx = null;
  for (const label of labels) {
    if (!label || !label.Name) continue;
    const name = label.Name.toLowerCase();
    if ((name.includes('bench') || name.includes('chair')) && Array.isArray(label.Instances)) {
      for (const inst of label.Instances) {
        if (inst.BoundingBox) {
          const tt = Math.floor(inst.BoundingBox.Top * imgH);
          benchTopPx = benchTopPx === null ? tt : Math.min(benchTopPx, tt);
        }
      }
    }
  }
  return benchTopPx;
}

// Optional conservative bottom guard: if no label but we want to be safe,
// cap bottom to ~92% of image height. This can be tuned or disabled by default.
function conservativeBottomCap(imgH) {
  return Math.floor(imgH * 0.92);
}

function clampCrop(crop, imgW, imgH) {
  let { left, top, width, height } = crop;
  left = Math.max(0, left);
  top = Math.max(0, top);
  width = Math.max(1, width);
  height = Math.max(1, height);

  if (left + width > imgW) {
    width = imgW - left;
  }
  if (top + height > imgH) {
    height = imgH - top;
  }
  return { left, top, width, height };
}

function createCrop(silhouetteUnion, faces, labels, imgW, imgH, headMarginPercent) {
  const aspect = imgW / imgH;

  // Head guard
  const tallestHeadTopPxRaw = getTallestHeadTopPx(faces, imgH);
  // Head margin in px (based on final crop height, but start with image-based approximation)
  const headMarginPxTarget = Math.floor((headMarginPercent / 100) * imgH);

  // Content bounds
  let contentLeft = silhouetteUnion.left;
  let contentRight = silhouetteUnion.right;
  let contentTop = silhouetteUnion.top;
  let contentBottom = silhouetteUnion.bottom;

  // Bench label guard
  const benchTopPx = findBenchTopPx(labels, imgH);
  if (benchTopPx !== null) {
    contentBottom = Math.min(contentBottom, Math.max(0, benchTopPx - BENCH_BOTTOM_PADDING_PX));
  } else {
    // Optional conservative bottom cap when no label is present
    contentBottom = Math.min(contentBottom, conservativeBottomCap(imgH));
  }

  // Ensure content bounds are sane
  if (contentRight <= contentLeft) {
    contentLeft = 0;
    contentRight = imgW;
  }
  if (contentBottom <= contentTop) {
    contentTop = 0;
    contentBottom = imgH;
  }

  // Start with content bbox + margins, then enforce aspect ratio
  let contentW = contentRight - contentLeft;
  let contentH = contentBottom - contentTop;

  // Add margins: horizontal to preserve arms; vertical for aesthetics
  const minHorizMargin = Math.floor(MIN_HORIZONTAL_MARGIN_PCT_OF_IMG_WIDTH * imgW);
  let marginX = Math.max(minHorizMargin, Math.floor(0.12 * contentW));
  let marginY = Math.floor(0.08 * contentH);

  let boxLeft = Math.max(0, contentLeft - marginX);
  let boxRight = Math.min(imgW, contentRight + marginX);
  let boxTop = Math.max(0, contentTop - marginY);
  let boxBottom = Math.min(imgH, contentBottom + marginY);

  let boxW = boxRight - boxLeft;
  let boxH = boxBottom - boxTop;

  // Adjust to original aspect ratio by expanding where possible, otherwise shrinking minimally
  let cropW = boxW;
  let cropH = boxH;
  let cropLeft = boxLeft;
  let cropTop = boxTop;

  const boxAspect = boxW / boxH;
  if (Math.abs(boxAspect - aspect) > 0.001) {
    if (boxAspect > aspect) {
      // too wide; increase height if possible
      cropH = Math.min(imgH, Math.floor(boxW / aspect));
      const expand = cropH - boxH;
      cropTop = Math.max(0, boxTop - Math.floor(expand / 2));
      if (cropTop + cropH > imgH) cropTop = imgH - cropH;
    } else {
      // too tall; increase width if possible
      cropW = Math.min(imgW, Math.floor(boxH * aspect));
      const expand = cropW - boxW;
      cropLeft = Math.max(0, boxLeft - Math.floor(expand / 2));
      if (cropLeft + cropW > imgW) cropLeft = imgW - cropW;
    }
  }

  // Head guard: if tallest head exists, enforce the margin from the top
  if (tallestHeadTopPxRaw !== null) {
    // We want tallest head to be at least headMarginPxTarget below the crop top
    const currentHeadMargin = tallestHeadTopPxRaw - cropTop;
    if (currentHeadMargin < headMarginPxTarget) {
      // Try to move crop up first
      const neededUp = headMarginPxTarget - currentHeadMargin;
      const newTop = Math.max(0, cropTop - neededUp);
      const deltaUp = cropTop - newTop;
      cropTop = newTop;

      // If still not enough (top is 0), try to grow height downward within bounds
      const currentMarginAfterMove = tallestHeadTopPxRaw - cropTop;
      if (currentMarginAfterMove < headMarginPxTarget) {
        const extraNeeded = headMarginPxTarget - currentMarginAfterMove;
        const maxGrow = imgH - (cropTop + cropH);
        const growBy = Math.min(extraNeeded, maxGrow);
        cropH += growBy;
      }

      // If aspect got affected by height growth (it won't, we grew only height), re-sync width to keep aspect
      const newAspect = cropW / cropH;
      if (Math.abs(newAspect - aspect) > 0.0001) {
        // expand width if possible to match aspect; else shrink height minimally
        const targetW = Math.floor(cropH * aspect);
        if (targetW <= imgW) {
          // adjust horizontally around current center
          const centerX = cropLeft + Math.floor(cropW / 2);
          cropW = targetW;
          cropLeft = Math.max(0, centerX - Math.floor(cropW / 2));
          if (cropLeft + cropW > imgW) cropLeft = imgW - cropW;
        } else {
          // fallback: shrink height
          const targetH = Math.floor(cropW / aspect);
          const reduce = cropH - targetH;
          cropH -= Math.max(0, reduce);
        }
      }
    }
  }

  // Final clamp and conservative size cap
  cropW = Math.min(cropW, Math.floor(imgW * MAX_CROP_RATIO));
  cropH = Math.min(cropH, Math.floor(imgH * MAX_CROP_RATIO));

  // Center crop within permissible area if we capped size
  if (cropLeft + cropW > imgW) cropLeft = imgW - cropW;
  if (cropTop + cropH > imgH) cropTop = imgH - cropH;
  cropLeft = Math.max(0, cropLeft);
  cropTop = Math.max(0, cropTop);

  return clampCrop({ left: cropLeft, top: cropTop, width: cropW, height: cropH }, imgW, imgH);
}

exports.handler = async (event) => {
  try {
    const bucket = event.bucket;
    const key = event.key;
    const headMarginPercent = Number.isFinite(event.head_margin_percent)
      ? Number(event.head_margin_percent)
      : DEFAULT_HEAD_MARGIN_PERCENT;

    if (!bucket || !key) {
      return {
        statusCode: 400,
        body: JSON.stringify({ success: false, error: 'Missing bucket or key', crop: {} })
      };
    }

    const { buffer, width: imgW, height: imgH } = await getImageBufferAndDims(bucket, key);

    // Use a resized buffer for Rekognition (faster), preserving aspect
    const resized = await sharp(buffer)
      .resize(1600, Math.floor(1600 * imgH / imgW), { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();

    const [faces, labels] = await Promise.all([
      detectFaces(resized),
      detectLabels(resized)
    ]);

    // Build silhouettes from faces (if any)
    const silhouettes = (faces || []).map(f => estimateSilhouetteFromFace(f, imgW, imgH));
    const union = unionSilhouettes(silhouettes, imgW, imgH);

    // If no faces at all and no labels, return full image crop (fallback)
    if ((!faces || faces.length === 0) && (!labels || labels.length === 0)) {
      const crop = { left: 0, top: 0, width: imgW, height: imgH };
      return {
        statusCode: 200,
        body: JSON.stringify({
          success: true,
          crop,
          image: { width: imgW, height: imgH },
          cropValidation: { right: crop.left + crop.width, bottom: crop.top + crop.height, withinBounds: true },
          notes: ['no_faces_no_labels_fallback']
        })
      };
    }

    // Create the crop with guards
    const crop = createCrop(union, faces || [], labels || [], imgW, imgH, headMarginPercent);

    const withinBounds =
      crop.left >= 0 &&
      crop.top >= 0 &&
      (crop.left + crop.width) <= imgW &&
      (crop.top + crop.height) <= imgH;

    return {
      statusCode: 200,
      body: JSON.stringify({
        success: true,
        crop,
        image: { width: imgW, height: imgH },
        cropValidation: { right: crop.left + crop.width, bottom: crop.top + crop.height, withinBounds },
        notes: [
          `head_margin_percent=${headMarginPercent}`,
          'strict_head_guard',
          'arms_padding_expanded',
          'bench_guard_label_or_conservative'
        ]
      })
    };
  } catch (err) {
    return {
      statusCode: 500,
      body: JSON.stringify({
        success: false,
        error: err?.message || String(err),
        crop: { left: 0, top: 0, width: 0, height: 0 }
      })
    };
  }
};
