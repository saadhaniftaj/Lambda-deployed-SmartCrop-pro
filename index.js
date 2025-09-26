const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
const { RekognitionClient, DetectFacesCommand, DetectLabelsCommand } = require('@aws-sdk/client-rekognition');

const s3Client = new S3Client({ region: process.env.AWS_REGION || 'eu-west-2' });
const rekognitionClient = new RekognitionClient({ region: process.env.AWS_REGION || 'eu-west-2' });

//sharp is used for image processing
const sharp = require('sharp');

// Function to sample background color from the image
async function sampleBackgroundColor(buffer, width, height) {
  try {
    // Get a small sample of the image for color analysis
    const sampleImage = await sharp(buffer)
      .resize(200, 200, { fit: 'fill' })
      .raw()
      .toBuffer();
    
    // Sample colors from edges (likely background areas)
    const samples = [];
    const sampleWidth = 200;
    const sampleHeight = 200;
    
    // Sample top edge
    for (let x = 20; x < sampleWidth - 20; x += 10) {
      const offset = (5 * sampleWidth + x) * 3;
      samples.push({
        r: sampleImage[offset],
        g: sampleImage[offset + 1],
        b: sampleImage[offset + 2]
      });
    }
    
    // Sample left and right edges
    for (let y = 20; y < sampleHeight - 20; y += 10) {
      // Left edge
      const leftOffset = (y * sampleWidth + 5) * 3;
      samples.push({
        r: sampleImage[leftOffset],
        g: sampleImage[leftOffset + 1],
        b: sampleImage[leftOffset + 2]
      });
      
      // Right edge
      const rightOffset = (y * sampleWidth + (sampleWidth - 5)) * 3;
      samples.push({
        r: sampleImage[rightOffset],
        g: sampleImage[rightOffset + 1],
        b: sampleImage[rightOffset + 2]
      });
    }
    
    // Calculate average background color
    let rSum = 0, gSum = 0, bSum = 0;
    samples.forEach(sample => {
      rSum += sample.r;
      gSum += sample.g;
      bSum += sample.b;
    });
    
    const avgR = Math.round(rSum / samples.length);
    const avgG = Math.round(gSum / samples.length);
    const avgB = Math.round(bSum / samples.length);
    
    console.log(`Background color sampled: RGB(${avgR}, ${avgG}, ${avgB}) from ${samples.length} samples`);
    
    return { r: avgR, g: avgG, b: avgB };
  } catch (error) {
    console.log('Background sampling failed, using default:', error.message);
    return { r: 150, g: 150, b: 160 }; // Default blue-grey school background
  }
}

// Function to detect unwanted objects (benches, furniture) by color difference
async function detectUnwantedObjects(buffer, width, height, backgroundColor) {
  try {
    // Get a medium-resolution sample for object detection
    const sampleImage = await sharp(buffer)
      .resize(400, Math.round(400 * height / width), { fit: 'fill' })
      .raw()
      .toBuffer();
    
    const sampleWidth = 400;
    const sampleHeight = Math.round(400 * height / width);
    const colorTolerance = 50; // Increased tolerance to reduce false positives
    
    // Check bottom edge for objects (benches, etc.) - require multiple pixels
    let bottomObjectDetected = false;
    const bottomSamples = [];
    let bottomObjectPixels = 0;
    const minBottomObjectPixels = 5; // Need at least 5 different pixels to confirm bottom object
    
    // Sample bottom 10% of image
    const bottomStartY = Math.floor(sampleHeight * 0.9);
    for (let y = bottomStartY; y < sampleHeight - 5; y += 3) {
      for (let x = 20; x < sampleWidth - 20; x += 10) {
        const offset = (y * sampleWidth + x) * 3;
        if (offset + 2 < sampleImage.length) {
          const r = sampleImage[offset];
          const g = sampleImage[offset + 1];
          const b = sampleImage[offset + 2];
          
          // Calculate color difference from background
          const colorDiff = Math.abs(r - backgroundColor.r) + 
                           Math.abs(g - backgroundColor.g) + 
                           Math.abs(b - backgroundColor.b);
          
          bottomSamples.push({ x, y, colorDiff, r, g, b });
          
          // If significantly different from background, likely an object
          if (colorDiff > colorTolerance) {
            bottomObjectPixels++;
          }
        }
      }
    }
    
    // Only mark as object detected if we have enough different pixels
    bottomObjectDetected = bottomObjectPixels >= minBottomObjectPixels;
    //the person is alwyas going to be at the bottom so its always going to find something. lets disable for now
    bottomObjectDetected = false;

    // Check corners for objects - require multiple pixels to confirm
    const corners = {
      bottomLeft: false,
      bottomRight: false,
      topLeft: false,
      topRight: false
    };
    
    const cornerSize = Math.min(sampleWidth, sampleHeight) * 0.10; // Even smaller corner
    const minObjectPixels = 10; // Need at least 8 different pixels to confirm object (much higher threshold)
    const cornerColorTolerance = colorTolerance + 20; // Even higher tolerance for corners (70 total)
    
    // Bottom-left corner
    let bottomLeftObjectPixels = 0;
    let bottomLeftTotalPixels = 0;
    for (let y = sampleHeight - cornerSize; y < sampleHeight; y += 6) {
      for (let x = 0; x < cornerSize; x += 6) {
        const offset = (y * sampleWidth + x) * 3;
        if (offset + 2 < sampleImage.length) {
          bottomLeftTotalPixels++;
          const colorDiff = Math.abs(sampleImage[offset] - backgroundColor.r) + 
                           Math.abs(sampleImage[offset + 1] - backgroundColor.g) + 
                           Math.abs(sampleImage[offset + 2] - backgroundColor.b);
          if (colorDiff > cornerColorTolerance) {
            bottomLeftObjectPixels++;
          }
        }
      }
    }
    
    // Only detect object if we have enough pixels AND a significant percentage
    const bottomLeftObjectPercentage = bottomLeftTotalPixels > 0 ? (bottomLeftObjectPixels / bottomLeftTotalPixels) : 0;
    corners.bottomLeft = bottomLeftObjectPixels >= minObjectPixels && bottomLeftObjectPercentage > 0.3;
    
    // Bottom-right corner
    let bottomRightObjectPixels = 0;
    let bottomRightTotalPixels = 0;
    for (let y = sampleHeight - cornerSize; y < sampleHeight; y += 6) {
      for (let x = sampleWidth - cornerSize; x < sampleWidth; x += 6) {
        const offset = (y * sampleWidth + x) * 3;
        if (offset + 2 < sampleImage.length) {
          bottomRightTotalPixels++;
          const colorDiff = Math.abs(sampleImage[offset] - backgroundColor.r) + 
                           Math.abs(sampleImage[offset + 1] - backgroundColor.g) + 
                           Math.abs(sampleImage[offset + 2] - backgroundColor.b);
          if (colorDiff > cornerColorTolerance) {
            bottomRightObjectPixels++;
          }
        }
      }
    }
    
    // Only detect object if we have enough pixels AND a significant percentage
    const bottomRightObjectPercentage = bottomRightTotalPixels > 0 ? (bottomRightObjectPixels / bottomRightTotalPixels) : 0;
    corners.bottomRight = bottomRightObjectPixels >= minObjectPixels && bottomRightObjectPercentage > 0.3;
    
    // Calculate safe bottom boundary
    let safeBottomRatio = 1.0; // Default: can go to bottom
    
    if (bottomObjectDetected || corners.bottomLeft || corners.bottomRight) {
      // Objects detected, be more conservative
      safeBottomRatio = 0.85; // Don't go below 85% of image height
      console.log(`Objects detected - bottom: ${bottomObjectDetected} (${bottomObjectPixels}/${minBottomObjectPixels} pixels), corners: BL=${corners.bottomLeft} (${bottomLeftObjectPixels}/${minObjectPixels}, ${(bottomLeftObjectPercentage * 100).toFixed(1)}%), BR=${corners.bottomRight} (${bottomRightObjectPixels}/${minObjectPixels}, ${(bottomRightObjectPercentage * 100).toFixed(1)}%)`);

      // Calculate the safe bottom ratio based on the detected objects
      let bottomLeftBoundary = sampleHeight; // Default to full height
      let bottomRightBoundary = sampleHeight; // Default to full height
      
      if (corners.bottomLeft){
        // Go from bottom left up until we find the background color
        for (let y = sampleHeight - cornerSize; y >= 0; y--) {
          let backgroundFound = false;
          for (let x = 0; x < cornerSize; x++) {
            const offset = (y * sampleWidth + x) * 3;
            if (offset + 2 < sampleImage.length) {
              const colorDiff = Math.abs(sampleImage[offset] - backgroundColor.r) + 
                               Math.abs(sampleImage[offset + 1] - backgroundColor.g) + 
                               Math.abs(sampleImage[offset + 2] - backgroundColor.b);
              if (colorDiff <= cornerColorTolerance) {
                bottomLeftBoundary = y;
                backgroundFound = true;
                break;
              }
            }
          }
          if (backgroundFound) break;
        }
      }

      if (corners.bottomRight){
        // Go from bottom right up until we find the background color
        for (let y = sampleHeight - cornerSize; y >= 0; y--) {
          let backgroundFound = false;
          for (let x = sampleWidth - cornerSize; x < sampleWidth; x++) {
            const offset = (y * sampleWidth + x) * 3;
            if (offset + 2 < sampleImage.length) {
              const colorDiff = Math.abs(sampleImage[offset] - backgroundColor.r) + 
                               Math.abs(sampleImage[offset + 1] - backgroundColor.g) + 
                               Math.abs(sampleImage[offset + 2] - backgroundColor.b);
              if (colorDiff <= cornerColorTolerance) {
                bottomRightBoundary = y;
                backgroundFound = true;
                break;
              }
            }
          }
          if (backgroundFound) break;
        }
      }

      // Calculate the safe bottom ratio based on the lowest boundary found
      const bottomBoundary = Math.min(bottomLeftBoundary, bottomRightBoundary);
      safeBottomRatio = Math.max(0.7, bottomBoundary / sampleHeight); // Minimum 70% to avoid too aggressive cropping
      
      console.log(`Calculated boundaries - BL: ${bottomLeftBoundary}, BR: ${bottomRightBoundary}, final: ${bottomBoundary}, ratio: ${safeBottomRatio.toFixed(3)}`);

    } else {
      // No objects detected, can use full image height
      safeBottomRatio = 1.0; // Can go to 100% of image height (full image)
      console.log(`No objects detected in bottom area - bottom: ${bottomObjectPixels}/${minBottomObjectPixels} pixels, corners: BL=${bottomLeftObjectPixels}/${minObjectPixels} (${(bottomLeftObjectPercentage * 100).toFixed(1)}%), BR=${bottomRightObjectPixels}/${minObjectPixels} (${(bottomRightObjectPercentage * 100).toFixed(1)}%) - using full image height`);
    }
    
    return {
      safeBottomRatio,
      bottomObjectDetected,
      corners,
      backgroundColor,
      bottomSampleCount: bottomSamples.length
    };
    
  } catch (error) {
    console.log('Object detection failed, using conservative boundary:', error.message);
    return {
      safeBottomRatio: 0.85,
      bottomObjectDetected: true,
      corners: { bottomLeft: true, bottomRight: true, topLeft: false, topRight: false },
      backgroundColor,
      bottomSampleCount: 0
    };
  }
}

// Function to create a comprehensive silhouette bounding box from face detection
async function createPersonSilhouette(faceDetails, dimensions, buffer) {
  const { width, height } = dimensions;
  
  // Sample background color and detect unwanted objects
  console.log('Analyzing background and detecting objects...');
  const backgroundColor = await sampleBackgroundColor(buffer, width, height);
  const objectAnalysis = await detectUnwantedObjects(buffer, width, height, backgroundColor);
  
  let silhouetteBounds = {
    minX: width,
    maxX: 0,
    minY: height,
    maxY: 0,
    faces: []
  };

  faceDetails.forEach((face, index) => {
    const bbox = face.BoundingBox;
    
    // Convert relative coordinates to absolute pixels
    const faceX = Math.floor(bbox.Left * width);
    const faceY = Math.floor(bbox.Top * height);
    const faceWidth = Math.floor(bbox.Width * width);
    const faceHeight = Math.floor(bbox.Height * height);
    
    console.log(`Face ${index + 1}: x=${faceX}, y=${faceY}, w=${faceWidth}, h=${faceHeight}`);
    
    // Estimate full person silhouette based on face position
    // School photos typically show head and shoulders, sometimes full body
    
    // Hair and head top: extend above face by 25% of face height
    const hairExtension = Math.floor(faceHeight * 0.25);
    const headTop = Math.max(0, faceY - hairExtension);
    
    // Shoulders and arms: extend face width by 80% on each side
    const shoulderExtension = Math.floor(faceWidth * 0.8);
    const shoulderLeft = Math.max(0, faceX - shoulderExtension);
    const shoulderRight = Math.min(width, faceX + faceWidth + shoulderExtension);
    
    // Body height: estimate based on photo composition
    // For school photos, be more conservative to avoid benches/furniture
    
    // Detect if person is likely sitting (face in lower portion of image)
    const faceVerticalPosition = (faceY + faceHeight/2) / height;
    const isLikelySitting = faceVerticalPosition > 0.6; // Face in bottom 40% suggests sitting
    
    const isLikelyGroupPhoto = faceDetails.length > 1;
    
    let bodyMultiplier;
    if (isLikelySitting) {
      bodyMultiplier = 1.8; // Very conservative for sitting photos
    } else if (isLikelyGroupPhoto) {
      bodyMultiplier = 3.0; // Standard for groups
    } else {
      bodyMultiplier = 2.2; // Conservative for single standing person
    }
    
    const bodyExtension = Math.floor(faceHeight * bodyMultiplier);
    
    // Use dynamic bottom boundary based on object detection
    const maxReasonableBottom = Math.floor(height * objectAnalysis.safeBottomRatio);
    const bodyBottom = Math.min(height, Math.min(faceY + faceHeight + bodyExtension, maxReasonableBottom));
    
    console.log(`  Face ${index + 1} silhouette: face pos=${(faceVerticalPosition * 100).toFixed(1)}%, sitting=${isLikelySitting}, body multiplier=${bodyMultiplier}, extension=${bodyExtension}, bottom=${bodyBottom} (safe max: ${maxReasonableBottom}, ratio: ${objectAnalysis.safeBottomRatio})`);
    
    // Store individual face silhouette
    const faceSilhouette = {
      faceIndex: index,
      originalFace: { x: faceX, y: faceY, width: faceWidth, height: faceHeight },
      silhouette: {
        x: shoulderLeft,
        y: headTop,
        width: shoulderRight - shoulderLeft,
        height: bodyBottom - headTop
      },
      confidence: face.Confidence
    };
    
    silhouetteBounds.faces.push(faceSilhouette);
    
    // Update overall bounding box
    silhouetteBounds.minX = Math.min(silhouetteBounds.minX, shoulderLeft);
    silhouetteBounds.maxX = Math.max(silhouetteBounds.maxX, shoulderRight);
    silhouetteBounds.minY = Math.min(silhouetteBounds.minY, headTop);
    silhouetteBounds.maxY = Math.max(silhouetteBounds.maxY, bodyBottom);
  });

  // Add some padding to the overall silhouette
  const padding = Math.min(width, height) * 0.02; // 2% padding
  silhouetteBounds.minX = Math.max(0, silhouetteBounds.minX - padding);
  silhouetteBounds.maxX = Math.min(width, silhouetteBounds.maxX + padding);
  silhouetteBounds.minY = Math.max(0, silhouetteBounds.minY - padding);
  silhouetteBounds.maxY = Math.min(height, silhouetteBounds.maxY + padding);

  return {
    bounds: silhouetteBounds,
    width: silhouetteBounds.maxX - silhouetteBounds.minX,
    height: silhouetteBounds.maxY - silhouetteBounds.minY,
    centerX: silhouetteBounds.minX + (silhouetteBounds.maxX - silhouetteBounds.minX) / 2,
    centerY: silhouetteBounds.minY + (silhouetteBounds.maxY - silhouetteBounds.minY) / 2,
    faceCount: faceDetails.length,
    objectAnalysis: objectAnalysis
  };
}

// Function to create optimal crop based on person silhouette
function createSilhouetteCrop(silhouette, originalDimensions, targetHeadPercentage = 0.08) {
  const { width: originalWidth, height: originalHeight } = originalDimensions;
  const originalAspectRatio = originalWidth / originalHeight;
  
  // Find the highest head position for proper framing
  let highestHeadY = originalHeight;
  silhouette.bounds.faces.forEach(face => {
    highestHeadY = Math.min(highestHeadY, face.silhouette.y);
  });
  
  console.log(`Highest head at Y: ${highestHeadY}`);
  console.log(`Silhouette bounds: ${silhouette.bounds.minX}-${silhouette.bounds.maxX}, ${silhouette.bounds.minY}-${silhouette.bounds.maxY}`);
  console.log(`Silhouette size: ${silhouette.width}x${silhouette.height}`);
  
  // Start with the actual silhouette size plus margin
  const marginFactor = 1.15; // 15% margin
  let baseCropWidth = Math.floor(silhouette.width * marginFactor);
  let baseCropHeight = Math.floor(silhouette.height * marginFactor);
  
  console.log(`Base crop size with margin: ${baseCropWidth}x${baseCropHeight}`);
  
  // Ensure base crop doesn't exceed 85% of image dimensions to guarantee actual cropping
  const maxCropRatio = 0.85;
  baseCropWidth = Math.min(baseCropWidth, Math.floor(originalWidth * maxCropRatio));
  baseCropHeight = Math.min(baseCropHeight, Math.floor(originalHeight * maxCropRatio));
  
  console.log(`Size-limited base crop: ${baseCropWidth}x${baseCropHeight}`);
  
  // Adjust to maintain original aspect ratio
  let cropWidth, cropHeight;
  const currentAspectRatio = baseCropWidth / baseCropHeight;
  
  if (currentAspectRatio > originalAspectRatio) {
    // Too wide for original aspect ratio - make it taller
    cropWidth = baseCropWidth;
    cropHeight = Math.floor(cropWidth / originalAspectRatio);
    
    // If height becomes too big, constrain by height instead
    if (cropHeight > Math.floor(originalHeight * maxCropRatio)) {
      cropHeight = Math.floor(originalHeight * maxCropRatio);
      cropWidth = Math.floor(cropHeight * originalAspectRatio);
    }
  } else {
    // Too tall for original aspect ratio - make it wider
    cropHeight = baseCropHeight;
    cropWidth = Math.floor(cropHeight * originalAspectRatio);
    
    // If width becomes too big, constrain by width instead
    if (cropWidth > Math.floor(originalWidth * maxCropRatio)) {
      cropWidth = Math.floor(originalWidth * maxCropRatio);
      cropHeight = Math.floor(cropWidth / originalAspectRatio);
    }
  }
  
  console.log(`Aspect ratio adjusted crop size: ${cropWidth}x${cropHeight}`);
  
  // Ensure crop doesn't exceed image bounds
  cropWidth = Math.min(cropWidth, originalWidth);
  cropHeight = Math.min(cropHeight, originalHeight);
  
  console.log(`Bounds-limited crop size: ${cropWidth}x${cropHeight}`);
  
  // Position crop with head at target percentage from top
  const targetHeadY = Math.floor(cropHeight * targetHeadPercentage);
  let cropY = Math.max(0, highestHeadY - targetHeadY);
  
  // Ensure crop fits within image height
  cropY = Math.min(cropY, originalHeight - cropHeight);
  
  // Center crop horizontally around silhouette center
  let cropX = Math.floor(silhouette.centerX - cropWidth / 2);
  
  // Ensure crop fits within image width
  cropX = Math.max(0, Math.min(cropX, originalWidth - cropWidth));
  
  console.log(`Final crop position: x=${cropX}, y=${cropY}, ${cropWidth}x${cropHeight}`);
  console.log(`Head will be at: ${((highestHeadY - cropY) / cropHeight * 100).toFixed(1)}% from top`);
  
  return {
    x: cropX,
    y: cropY,
    width: cropWidth,
    height: cropHeight,
    aspectRatio: originalAspectRatio,
    headPositionPercentage: ((highestHeadY - cropY) / cropHeight * 100).toFixed(1),
    silhouetteData: {
      originalSilhouette: silhouette.bounds,
      silhouetteWidth: silhouette.width,
      silhouetteHeight: silhouette.height,
      centerX: silhouette.centerX,
      centerY: silhouette.centerY,
      faceCount: silhouette.faceCount
    }
  };
}

// Function to reduce image file size and get dimensions
async function reduceImageSizeAndGetDimensions(buffer) {
  const metadata = await sharp(buffer).metadata();
  const resizedBuffer = await sharp(buffer)
    .jpeg({ mozjpeg: true })
    .toBuffer();

  return {
    buffer: resizedBuffer,
    originalDimensions: {
      width: metadata.width,
      height: metadata.height
    }
  };
}

// Main Lambda handler
exports.handler = async (event) => {
  const startTime = Date.now();
  console.log('AI-Enhanced School Photo Cropper v4.0');

  try {
    const { bucket, key } = event;

    if (!bucket || !key) {
      throw new Error('Missing bucket or key in event');
    }

    console.log(`Processing: s3://${bucket}/${key}`);

    // Download image
    const getObjectCommand = new GetObjectCommand({ Bucket: bucket, Key: key });
    const response = await s3Client.send(getObjectCommand);
    const buffer = Buffer.concat(await response.Body.toArray());

    console.log(`Downloaded image of size: ${buffer.length} bytes`);

    const { buffer: resizedBuffer, originalDimensions: dimensions } = await reduceImageSizeAndGetDimensions(buffer);

    // get bounding box of sillhouette
    const detectFacesCommand = new DetectFacesCommand({
      Image: {
        Bytes: resizedBuffer
      }
    });

    const detectFacesResponse = await rekognitionClient.send(detectFacesCommand);
    console.log(`Detected ${detectFacesResponse.FaceDetails.length} faces`);

    if (detectFacesResponse.FaceDetails.length === 0) {
      return {
        statusCode: 200,
        body: JSON.stringify({
          success: true,
          message: 'No faces detected, returning original image',
        })
      };
    }

    // Create comprehensive silhouette from detected faces
    console.log('Creating person silhouette from face detection...');
    const silhouette = await createPersonSilhouette(detectFacesResponse.FaceDetails, dimensions, buffer);
    
    console.log(`Silhouette created: ${silhouette.width}x${silhouette.height} at center (${silhouette.centerX}, ${silhouette.centerY})`);
    console.log(`Silhouette bounds: x=${silhouette.bounds.minX}-${silhouette.bounds.maxX}, y=${silhouette.bounds.minY}-${silhouette.bounds.maxY}`);
    console.log(`Object analysis: safe bottom ratio=${silhouette.objectAnalysis.safeBottomRatio}, objects detected=${silhouette.objectAnalysis.bottomObjectDetected}`);
    
    // Create optimal crop based on silhouette
    const cropResult = createSilhouetteCrop(silhouette, dimensions);
    
    console.log(`Generated crop: x=${cropResult.x}, y=${cropResult.y}, ${cropResult.width}x${cropResult.height}`);
    console.log(`Head positioned at ${cropResult.headPositionPercentage}% from top`);

    const processingTime = Date.now() - startTime;
    console.log(`Completed in ${processingTime}ms`);

    return {
      statusCode: 200,
      body: JSON.stringify({
        success: true,
        crop: {
          left: cropResult.x,
          top: cropResult.y,
          width: cropResult.width,
          height: cropResult.height,
          x: cropResult.x,
          y: cropResult.y,
          aspectRatio: cropResult.aspectRatio,
          headPositionPercentage: cropResult.headPositionPercentage,
          method: 'silhouette_based_crop'
        },
        facesFound: detectFacesResponse.FaceDetails.length,
        originalDimensions: dimensions,
        silhouetteData: cropResult.silhouetteData,
        objectAnalysis: {
          backgroundColor: silhouette.objectAnalysis.backgroundColor,
          safeBottomRatio: silhouette.objectAnalysis.safeBottomRatio,
          bottomObjectDetected: silhouette.objectAnalysis.bottomObjectDetected,
          corners: silhouette.objectAnalysis.corners
        },
        processingTimeMs: processingTime,
        faceDetails: detectFacesResponse.FaceDetails.map((face, index) => ({
          index: index,
          confidence: face.Confidence,
          boundingBox: face.BoundingBox,
          estimatedSilhouette: silhouette.bounds.faces[index]?.silhouette
        }))
      })
    };
  } catch (error) {
    console.error('Error:', error);
    return {
      statusCode: 500,
      body: JSON.stringify({
        success: false,
        error: error.message
      })
    };
  }
};
