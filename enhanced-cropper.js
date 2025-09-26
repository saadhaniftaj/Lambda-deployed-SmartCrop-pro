const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
const { RekognitionClient, DetectFacesCommand, DetectLabelsCommand } = require('@aws-sdk/client-rekognition');

const s3Client = new S3Client({ region: process.env.AWS_REGION || 'eu-west-2' });
const rekognitionClient = new RekognitionClient({ region: process.env.AWS_REGION || 'eu-west-2' });
const sharp = require('sharp');

// Enhanced configuration with intelligent defaults
const CONFIG = {
  // Crop positioning
  TARGET_HEAD_POSITION: 0.08, // 8% from top for professional look
  MIN_HEAD_POSITION: 0.05,    // 5% minimum
  MAX_HEAD_POSITION: 0.15,    // 15% maximum
  
  // Aspect ratio handling
  MAX_CROP_RATIO: 0.90,       // Never crop more than 90% of original
  MIN_CROP_RATIO: 0.50,       // Never crop less than 50% of original
  
  // Person detection
  PERSON_CONFIDENCE_THRESHOLD: 0.7,
  FACE_CONFIDENCE_THRESHOLD: 0.8,
  
  // Object detection
  BENCH_DETECTION_ENABLED: true,
  FURNITURE_DETECTION_ENABLED: true,
  
  // Fallback strategies
  ENABLE_FALLBACK_STRATEGIES: true,
  MULTI_STRATEGY_VALIDATION: true
};

/**
 * Enhanced face detection with confidence scoring
 */
async function detectFacesWithConfidence(imageBuffer) {
  try {
    const command = new DetectFacesCommand({
      Image: { Bytes: imageBuffer },
      Attributes: ['ALL']
    });
    
    const response = await rekognitionClient.send(command);
    
    // Filter and score faces
    const validFaces = response.FaceDetails
      .filter(face => face.Confidence >= CONFIG.FACE_CONFIDENCE_THRESHOLD)
      .map(face => ({
        ...face,
        qualityScore: calculateFaceQuality(face),
        estimatedPersonBounds: estimatePersonFromFace(face)
      }))
      .sort((a, b) => b.qualityScore - a.qualityScore); // Best faces first
    
    console.log(`Detected ${validFaces.length} high-quality faces`);
    return validFaces;
  } catch (error) {
    console.error('Face detection error:', error);
    return [];
  }
}

/**
 * Enhanced person detection using both face and person detection
 */
async function detectPersonsIntelligently(imageBuffer) {
  try {
    // Run both face and person detection in parallel
    const [facesResponse, labelsResponse] = await Promise.all([
      detectFacesWithConfidence(imageBuffer),
      detectLabelsIntelligently(imageBuffer)
    ]);
    
    const persons = labelsResponse.filter(label => 
      label.Name === 'Person' && 
      label.Confidence >= CONFIG.PERSON_CONFIDENCE_THRESHOLD
    );
    
    // Combine face and person detection for better accuracy
    const combinedPersons = combineFaceAndPersonDetection(facesResponse, persons);
    
    console.log(`Intelligent person detection: ${combinedPersons.length} persons found`);
    return combinedPersons;
  } catch (error) {
    console.error('Person detection error:', error);
    return [];
  }
}

/**
 * Enhanced label detection with intelligent filtering
 */
async function detectLabelsIntelligently(imageBuffer) {
  try {
    const command = new DetectLabelsCommand({
      Image: { Bytes: imageBuffer },
      MaxLabels: 20,
      MinConfidence: 0.6
    });
    
    const response = await rekognitionClient.send(command);
    
    // Filter for relevant labels
    const relevantLabels = response.Labels.filter(label => {
      const name = label.Name.toLowerCase();
      return name.includes('person') || 
             name.includes('bench') || 
             name.includes('chair') || 
             name.includes('furniture') ||
             name.includes('table');
    });
    
    return relevantLabels;
  } catch (error) {
    console.error('Label detection error:', error);
    return [];
  }
}

/**
 * Calculate face quality score based on multiple factors
 */
function calculateFaceQuality(face) {
  let score = face.Confidence / 100; // Base confidence score
  
  // Bonus for good pose
  if (face.Pose) {
    const roll = Math.abs(face.Pose.Roll || 0);
    const yaw = Math.abs(face.Pose.Yaw || 0);
    const pitch = Math.abs(face.Pose.Pitch || 0);
    
    // Penalize extreme angles
    if (roll < 10 && yaw < 15 && pitch < 10) {
      score += 0.2; // Good pose bonus
    } else {
      score -= Math.min(0.3, (roll + yaw + pitch) / 100);
    }
  }
  
  // Bonus for good lighting
  if (face.Quality) {
    const brightness = face.Quality.Brightness || 50;
    const sharpness = face.Quality.Sharpness || 50;
    
    if (brightness > 40 && brightness < 80 && sharpness > 40) {
      score += 0.1;
    }
  }
  
  return Math.max(0, Math.min(1, score));
}

/**
 * Estimate person bounds from face with intelligent scaling
 */
function estimatePersonFromFace(face) {
  const bbox = face.BoundingBox;
  
  // Intelligent body estimation based on face size and position
  const faceWidth = bbox.Width;
  const faceHeight = bbox.Height;
  const faceArea = faceWidth * faceHeight;
  
  // Estimate if person is sitting or standing based on face position
  const faceVerticalPosition = bbox.Top + bbox.Height / 2;
  const isLikelySitting = faceVerticalPosition > 0.6;
  
  // Dynamic body multipliers based on face size and position
  let bodyWidthMultiplier, bodyHeightMultiplier;
  
  if (isLikelySitting) {
    bodyWidthMultiplier = 2.5;  // Wider for sitting
    bodyHeightMultiplier = 2.0; // Shorter for sitting
  } else if (faceArea > 0.05) { // Large face = close up
    bodyWidthMultiplier = 2.0;
    bodyHeightMultiplier = 3.5;
  } else { // Small face = far away
    bodyWidthMultiplier = 1.8;
    bodyHeightMultiplier = 4.0;
  }
  
  // Calculate person bounds
  const personWidth = Math.min(0.95, faceWidth * bodyWidthMultiplier);
  const personHeight = Math.min(0.95, faceHeight * bodyHeightMultiplier);
  
  // Center horizontally, extend downward
  const personLeft = Math.max(0, bbox.Left - (personWidth - faceWidth) / 2);
  const personTop = Math.max(0, bbox.Top - faceHeight * 0.2); // Small hair buffer
  const personBottom = Math.min(1, personTop + personHeight);
  
  return {
    Left: personLeft,
    Top: personTop,
    Width: personWidth,
    Height: personBottom - personTop,
    confidence: face.Confidence,
    isSitting: isLikelySitting,
    faceArea: faceArea
  };
}

/**
 * Combine face and person detection for better accuracy
 */
function combineFaceAndPersonDetection(faces, personLabels) {
  const combinedPersons = [];
  
  // Start with face-based estimates
  faces.forEach(face => {
    if (face.estimatedPersonBounds) {
      combinedPersons.push({
        source: 'face',
        bounds: face.estimatedPersonBounds,
        confidence: face.Confidence,
        qualityScore: face.qualityScore,
        face: face
      });
    }
  });
  
  // Add person detection results
  personLabels.forEach(person => {
    if (person.Instances && person.Instances.length > 0) {
      person.Instances.forEach(instance => {
        combinedPersons.push({
          source: 'person_detection',
          bounds: instance.BoundingBox,
          confidence: person.Confidence,
          qualityScore: person.Confidence / 100
        });
      });
    }
  });
  
  // Merge overlapping detections
  return mergeOverlappingDetections(combinedPersons);
}

/**
 * Merge overlapping person detections intelligently
 */
function mergeOverlappingDetections(persons) {
  if (persons.length <= 1) return persons;
  
  const merged = [];
  const used = new Set();
  
  persons.forEach((person, i) => {
    if (used.has(i)) return;
    
    const current = person;
    const overlapping = [current];
    used.add(i);
    
    // Find overlapping detections
    persons.forEach((other, j) => {
      if (i !== j && !used.has(j)) {
        const overlap = calculateOverlap(current.bounds, other.bounds);
        if (overlap > 0.3) { // 30% overlap threshold
          overlapping.push(other);
          used.add(j);
        }
      }
    });
    
    // Merge overlapping detections
    if (overlapping.length > 1) {
      const mergedPerson = mergePersonDetections(overlapping);
      merged.push(mergedPerson);
    } else {
      merged.push(current);
    }
  });
  
  return merged.sort((a, b) => b.qualityScore - a.qualityScore);
}

/**
 * Calculate overlap between two bounding boxes
 */
function calculateOverlap(box1, box2) {
  const left = Math.max(box1.Left, box2.Left);
  const top = Math.max(box1.Top, box2.Top);
  const right = Math.min(box1.Left + box1.Width, box2.Left + box2.Width);
  const bottom = Math.min(box1.Top + box1.Height, box2.Top + box2.Height);
  
  if (left < right && top < bottom) {
    const intersection = (right - left) * (bottom - top);
    const union = box1.Width * box1.Height + box2.Width * box2.Height - intersection;
    return intersection / union;
  }
  
  return 0;
}

/**
 * Merge multiple person detections into one
 */
function mergePersonDetections(persons) {
  // Use the highest quality detection as base
  const best = persons.reduce((best, current) => 
    current.qualityScore > best.qualityScore ? current : best
  );
  
  // Expand bounds to include all detections
  let minLeft = best.bounds.Left;
  let minTop = best.bounds.Top;
  let maxRight = best.bounds.Left + best.bounds.Width;
  let maxBottom = best.bounds.Top + best.bounds.Height;
  
  persons.forEach(person => {
    minLeft = Math.min(minLeft, person.bounds.Left);
    minTop = Math.min(minTop, person.bounds.Top);
    maxRight = Math.max(maxRight, person.bounds.Left + person.bounds.Width);
    maxBottom = Math.max(maxBottom, person.bounds.Top + person.bounds.Height);
  });
  
  return {
    source: 'merged',
    bounds: {
      Left: minLeft,
      Top: minTop,
      Width: maxRight - minLeft,
      Height: maxBottom - minTop
    },
    confidence: Math.max(...persons.map(p => p.confidence)),
    qualityScore: Math.max(...persons.map(p => p.qualityScore)),
    mergedCount: persons.length
  };
}

/**
 * Intelligent object detection for benches and furniture
 */
async function detectObjectsIntelligently(imageBuffer, imageDimensions) {
  try {
    const labels = await detectLabelsIntelligently(imageBuffer);
    const objects = [];
    
    // Look for specific object types
    const objectTypes = ['Bench', 'Chair', 'Table', 'Furniture'];
    
    labels.forEach(label => {
      if (objectTypes.some(type => label.Name.toLowerCase().includes(type.toLowerCase()))) {
        if (label.Instances && label.Instances.length > 0) {
          label.Instances.forEach(instance => {
            objects.push({
              type: label.Name,
              bounds: instance.BoundingBox,
              confidence: label.Confidence
            });
          });
        }
      }
    });
    
    console.log(`Detected ${objects.length} objects:`, objects.map(o => o.type));
    return objects;
  } catch (error) {
    console.error('Object detection error:', error);
    return [];
  }
}

/**
 * Create intelligent crop with multiple strategies
 */
function createIntelligentCrop(persons, objects, imageDimensions, targetHeadPercentage = CONFIG.TARGET_HEAD_POSITION) {
  const { width, height } = imageDimensions;
  
  if (persons.length === 0) {
    return createFallbackCrop(imageDimensions);
  }
  
  // Try multiple crop strategies and pick the best one
  const strategies = [
    () => createOptimalCrop(persons, objects, imageDimensions, targetHeadPercentage),
    () => createConservativeCrop(persons, objects, imageDimensions),
    () => createAestheticCrop(persons, objects, imageDimensions)
  ];
  
  const crops = strategies.map(strategy => {
    try {
      return strategy();
    } catch (error) {
      console.error('Crop strategy error:', error);
      return null;
    }
  }).filter(crop => crop !== null);
  
  // Score and select the best crop
  const scoredCrops = crops.map(crop => ({
    ...crop,
    score: scoreCrop(crop, persons, imageDimensions)
  }));
  
  const bestCrop = scoredCrops.reduce((best, current) => 
    current.score > best.score ? current : best
  );
  
  console.log(`Selected crop with score: ${bestCrop.score.toFixed(2)}`);
  return bestCrop;
}

/**
 * Create optimal crop based on person detection
 */
function createOptimalCrop(persons, objects, imageDimensions, targetHeadPercentage) {
  const { width, height } = imageDimensions;
  
  // Find the best person (highest quality)
  const bestPerson = persons[0];
  const personBounds = bestPerson.bounds;
  
  // Convert to pixel coordinates
  const personLeft = Math.floor(personBounds.Left * width);
  const personTop = Math.floor(personBounds.Top * height);
  const personRight = Math.floor((personBounds.Left + personBounds.Width) * width);
  const personBottom = Math.floor((personBounds.Top + personBounds.Height) * height);
  
  // Adjust for objects (benches, etc.)
  let adjustedBottom = personBottom;
  objects.forEach(obj => {
    if (obj.type.toLowerCase().includes('bench') || obj.type.toLowerCase().includes('chair')) {
      const objTop = Math.floor(obj.bounds.Top * height);
      if (objTop < personBottom && objTop > personTop) {
        adjustedBottom = Math.min(adjustedBottom, objTop - 20); // 20px padding
      }
    }
  });
  
  // Calculate crop dimensions with intelligent margins
  const contentWidth = personRight - personLeft;
  const contentHeight = adjustedBottom - personTop;
  
  // Add intelligent margins (15% of content size, minimum 50px)
  const marginX = Math.max(50, Math.floor(contentWidth * 0.15));
  const marginY = Math.max(50, Math.floor(contentHeight * 0.15));
  
  let cropWidth = contentWidth + (marginX * 2);
  let cropHeight = contentHeight + (marginY * 2);
  
  // Maintain original aspect ratio
  const originalAspectRatio = width / height;
  const currentAspectRatio = cropWidth / cropHeight;
  
  if (currentAspectRatio > originalAspectRatio) {
    // Too wide, increase height
    cropHeight = Math.floor(cropWidth / originalAspectRatio);
  } else {
    // Too tall, increase width
    cropWidth = Math.floor(cropHeight * originalAspectRatio);
  }
  
  // Ensure crop doesn't exceed limits
  cropWidth = Math.min(cropWidth, Math.floor(width * CONFIG.MAX_CROP_RATIO));
  cropHeight = Math.min(cropHeight, Math.floor(height * CONFIG.MAX_CROP_RATIO));
  
  // Position crop with head at target percentage
  const targetHeadY = Math.floor(cropHeight * targetHeadPercentage);
  const cropY = Math.max(0, personTop - targetHeadY);
  const cropX = Math.max(0, Math.floor(personLeft + contentWidth/2 - cropWidth/2));
  
  // Ensure crop fits within image bounds
  const finalCropX = Math.min(cropX, width - cropWidth);
  const finalCropY = Math.min(cropY, height - cropHeight);
  
  return {
    x: finalCropX,
    y: finalCropY,
    width: cropWidth,
    height: cropHeight,
    strategy: 'optimal',
    headPosition: targetHeadPercentage,
    personCount: persons.length,
    objectCount: objects.length
  };
}

/**
 * Create conservative crop (safer but less aggressive)
 */
function createConservativeCrop(persons, objects, imageDimensions) {
  const { width, height } = imageDimensions;
  
  // Union all person bounds
  let minX = width, maxX = 0, minY = height, maxY = 0;
  
  persons.forEach(person => {
    const bounds = person.bounds;
    minX = Math.min(minX, bounds.Left * width);
    maxX = Math.max(maxX, (bounds.Left + bounds.Width) * width);
    minY = Math.min(minY, bounds.Top * height);
    maxY = Math.max(maxY, (bounds.Top + bounds.Height) * height);
  });
  
  // Add generous margins (25%)
  const marginX = Math.floor((maxX - minX) * 0.25);
  const marginY = Math.floor((maxY - minY) * 0.25);
  
  let cropWidth = (maxX - minX) + (marginX * 2);
  let cropHeight = (maxY - minY) + (marginY * 2);
  
  // Maintain aspect ratio
  const originalAspectRatio = width / height;
  if (cropWidth / cropHeight > originalAspectRatio) {
    cropHeight = Math.floor(cropWidth / originalAspectRatio);
  } else {
    cropWidth = Math.floor(cropHeight * originalAspectRatio);
  }
  
  // Limit size
  cropWidth = Math.min(cropWidth, Math.floor(width * 0.8));
  cropHeight = Math.min(cropHeight, Math.floor(height * 0.8));
  
  // Center the crop
  const cropX = Math.max(0, Math.floor((minX + maxX - cropWidth) / 2));
  const cropY = Math.max(0, Math.floor((minY + maxY - cropHeight) / 2));
  
  return {
    x: cropX,
    y: cropY,
    width: cropWidth,
    height: cropHeight,
    strategy: 'conservative',
    headPosition: 0.1, // 10% from top
    personCount: persons.length,
    objectCount: objects.length
  };
}

/**
 * Create aesthetic crop (focused on visual appeal)
 */
function createAestheticCrop(persons, objects, imageDimensions) {
  const { width, height } = imageDimensions;
  
  // Use rule of thirds for positioning
  const bestPerson = persons[0];
  const personCenterX = bestPerson.bounds.Left + bestPerson.bounds.Width / 2;
  const personCenterY = bestPerson.bounds.Top + bestPerson.bounds.Height / 2;
  
  // Calculate crop size (70% of image)
  const cropWidth = Math.floor(width * 0.7);
  const cropHeight = Math.floor(height * 0.7);
  
  // Position using rule of thirds
  const thirdX = width / 3;
  const thirdY = height / 3;
  
  let cropX, cropY;
  
  if (personCenterX < thirdX) {
    cropX = 0; // Left third
  } else if (personCenterX < 2 * thirdX) {
    cropX = Math.floor(thirdX); // Center third
  } else {
    cropX = Math.floor(2 * thirdX); // Right third
  }
  
  if (personCenterY < thirdY) {
    cropY = 0; // Top third
  } else if (personCenterY < 2 * thirdY) {
    cropY = Math.floor(thirdY); // Center third
  } else {
    cropY = Math.floor(2 * thirdY); // Bottom third
  }
  
  // Ensure crop fits
  cropX = Math.min(cropX, width - cropWidth);
  cropY = Math.min(cropY, height - cropHeight);
  
  return {
    x: cropX,
    y: cropY,
    width: cropWidth,
    height: cropHeight,
    strategy: 'aesthetic',
    headPosition: 0.12, // 12% from top
    personCount: persons.length,
    objectCount: objects.length
  };
}

/**
 * Score a crop based on multiple factors
 */
function scoreCrop(crop, persons, imageDimensions) {
  let score = 0;
  const { width, height } = imageDimensions;
  
  // Size score (prefer crops that are 60-80% of original)
  const sizeRatio = (crop.width * crop.height) / (width * height);
  if (sizeRatio >= 0.6 && sizeRatio <= 0.8) {
    score += 0.3;
  } else {
    score += 0.1;
  }
  
  // Aspect ratio score
  const originalRatio = width / height;
  const cropRatio = crop.width / crop.height;
  const ratioDiff = Math.abs(originalRatio - cropRatio) / originalRatio;
  if (ratioDiff < 0.05) {
    score += 0.2;
  } else {
    score += 0.1;
  }
  
  // Head position score
  if (crop.headPosition >= CONFIG.MIN_HEAD_POSITION && crop.headPosition <= CONFIG.MAX_HEAD_POSITION) {
    score += 0.2;
  }
  
  // Person coverage score
  const personCoverage = calculatePersonCoverage(crop, persons, imageDimensions);
  score += personCoverage * 0.3;
  
  return score;
}

/**
 * Calculate how well the crop covers the detected persons
 */
function calculatePersonCoverage(crop, persons, imageDimensions) {
  const { width, height } = imageDimensions;
  
  let totalCoverage = 0;
  persons.forEach(person => {
    const bounds = person.bounds;
    const personLeft = bounds.Left * width;
    const personTop = bounds.Top * height;
    const personRight = (bounds.Left + bounds.Width) * width;
    const personBottom = (bounds.Top + bounds.Height) * height;
    
    const cropLeft = crop.x;
    const cropTop = crop.y;
    const cropRight = crop.x + crop.width;
    const cropBottom = crop.y + crop.height;
    
    // Calculate intersection
    const intersectLeft = Math.max(personLeft, cropLeft);
    const intersectTop = Math.max(personTop, cropTop);
    const intersectRight = Math.min(personRight, cropRight);
    const intersectBottom = Math.min(personBottom, cropBottom);
    
    if (intersectLeft < intersectRight && intersectTop < intersectBottom) {
      const intersection = (intersectRight - intersectLeft) * (intersectBottom - intersectTop);
      const personArea = (personRight - personLeft) * (personBottom - personTop);
      totalCoverage += intersection / personArea;
    }
  });
  
  return totalCoverage / persons.length;
}

/**
 * Create fallback crop when no persons detected
 */
function createFallbackCrop(imageDimensions) {
  const { width, height } = imageDimensions;
  
  // Return a centered crop that's 80% of original size
  const cropWidth = Math.floor(width * 0.8);
  const cropHeight = Math.floor(height * 0.8);
  const cropX = Math.floor((width - cropWidth) / 2);
  const cropY = Math.floor((height - cropHeight) / 2);
  
  return {
    x: cropX,
    y: cropY,
    width: cropWidth,
    height: cropHeight,
    strategy: 'fallback',
    headPosition: 0.1,
    personCount: 0,
    objectCount: 0
  };
}

/**
 * Enhanced main handler with intelligent processing
 * EXACT format matching Tom's existing Lambda - drop-in replacement
 */
exports.handler = async (event, context) => {
  const startTime = Date.now();
  console.log('Intelligent School Photo Cropper v5.0 - Exact Format Match');
  
  try {
    // EXACT input format: {bucket: 'bucket_name', key: 'path/to/image.jpg'}
    const bucket = event.bucket;
    const key = event.key;
    
    // Input validation
    if (!bucket || !key) {
      console.error('Missing bucket or key in event');
      return {
        statusCode: 400,
        body: JSON.stringify({
          success: false,
          error: "Missing bucket or key",
          crop: {}
        })
      };
    }
    
    console.log(`Processing: s3://${bucket}/${key}`);
    
    // Download and process image
    const getObjectCommand = new GetObjectCommand({ Bucket: bucket, Key: key });
    const response = await s3Client.send(getObjectCommand);
    const buffer = Buffer.concat(await response.Body.toArray());
    
    console.log(`Downloaded image: ${buffer.length} bytes`);
    
    // Get image dimensions
    const metadata = await sharp(buffer).metadata();
    const imageDimensions = { width: metadata.width, height: metadata.height };
    
    // Optimize image for processing
    const processedBuffer = await sharp(buffer)
      .resize(1024, Math.floor(1024 * metadata.height / metadata.width), { fit: 'inside' })
      .jpeg({ quality: 85 })
      .toBuffer();
    
    // Intelligent detection
    console.log('Running intelligent person detection...');
    const persons = await detectPersonsIntelligently(processedBuffer);
    
    console.log('Running intelligent object detection...');
    const objects = await detectObjectsIntelligently(processedBuffer, imageDimensions);
    
    // Create intelligent crop
    console.log('Creating intelligent crop...');
    const cropResult = createIntelligentCrop(persons, objects, imageDimensions);
    
    const processingTime = Date.now() - startTime;
    console.log(`Completed in ${processingTime}ms`);
    
    // EXACT output format: {success: true, crop: {left, top, width, height}}
    return {
      statusCode: 200,
      body: JSON.stringify({
        success: true,
        crop: {
          left: Math.floor(cropResult.x),
          top: Math.floor(cropResult.y),
          width: Math.floor(cropResult.width),
          height: Math.floor(cropResult.height)
        }
      })
    };
    
  } catch (error) {
    console.error('Handler error:', error);
    
    // Try to get original dimensions for fallback crop
    let fallbackCrop = { left: 0, top: 0, width: 0, height: 0 };
    
    try {
      // If we have the image, use its dimensions for fallback
      if (event.bucket && event.key) {
        const getObjectCommand = new GetObjectCommand({ Bucket: event.bucket, Key: event.key });
        const response = await s3Client.send(getObjectCommand);
        const buffer = Buffer.concat(await response.Body.toArray());
        const metadata = await sharp(buffer).metadata();
        fallbackCrop = {
          left: 0,
          top: 0,
          width: metadata.width || 0,
          height: metadata.height || 0
        };
      }
    } catch (fallbackError) {
      console.error('Fallback dimension fetch failed:', fallbackError);
    }
    
    // Error response - always include crop for Laravel fallback
    return {
      statusCode: 500,
      body: JSON.stringify({
        success: false,
        error: error.message,
        crop: fallbackCrop
      })
    };
  }
};
