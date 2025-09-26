# Lambda Function Input Examples

## 📥 **Input Format**

The Lambda function receives input in this format:

```json
{
  "bucket": "rkoriginals",
  "key": "path/to/image.jpg"
}
```

## 🔄 **Input Processing Flow**

### **Step 1: Input Validation**
```javascript
const { bucket, key } = event;

if (!bucket || !key) {
  throw new Error('Missing bucket or key in event');
}
```

### **Step 2: S3 Image Download**
```javascript
const getObjectCommand = new GetObjectCommand({ Bucket: bucket, Key: key });
const response = await s3Client.send(getObjectCommand);
const buffer = Buffer.concat(await response.Body.toArray());
```

### **Step 3: Image Processing**
```javascript
// Get dimensions
const metadata = await sharp(buffer).metadata();
const imageDimensions = { width: metadata.width, height: metadata.height };

// Optimize for Rekognition
const processedBuffer = await sharp(buffer)
  .resize(1024, Math.floor(1024 * metadata.height / metadata.width), { fit: 'inside' })
  .jpeg({ quality: 85 })
  .toBuffer();
```

## 📋 **Input Examples**

### **Example 1: Single Person Photo**
```json
{
  "bucket": "rkoriginals",
  "key": "Dev/2024-25/e0209_s0024_oystermouth/DSC02399.JPG"
}
```

**Processing:**
- Downloads image from S3
- Detects 1 face with high confidence
- Creates optimal crop with head at 8% from top
- Returns crop coordinates

### **Example 2: Group Photo**
```json
{
  "bucket": "rkoriginals",
  "key": "Dev/2024-25/e0209_s0024_oystermouth/group_photo_001.JPG"
}
```

**Processing:**
- Downloads image from S3
- Detects multiple faces (2-5 people)
- Uses union of all person detections
- Creates crop that includes all people
- Uses conservative strategy for better coverage

### **Example 3: Photo with Bench**
```json
{
  "bucket": "rkoriginals",
  "key": "Dev/2024-25/e0209_s0024_oystermouth/bench_photo_002.JPG"
}
```

**Processing:**
- Downloads image from S3
- Detects person(s) and bench
- Adjusts crop to exclude bench
- Sets bottom boundary above bench top
- Returns crop that avoids furniture

### **Example 4: Poor Quality Photo**
```json
{
  "bucket": "rkoriginals",
  "key": "Dev/2024-25/e0209_s0024_oystermouth/blurry_photo_003.JPG"
}
```

**Processing:**
- Downloads image from S3
- Face detection fails or low confidence
- Falls back to person detection
- Uses conservative crop strategy
- Ensures something is always returned

## 🎯 **Input Processing Details**

### **What Happens Inside the Lambda:**

1. **Input Parsing**
   ```javascript
   const { bucket, key } = event;
   console.log(`Processing: s3://${bucket}/${key}`);
   ```

2. **S3 Download**
   ```javascript
   const getObjectCommand = new GetObjectCommand({ Bucket: bucket, Key: key });
   const response = await s3Client.send(getObjectCommand);
   const buffer = Buffer.concat(await response.Body.toArray());
   console.log(`Downloaded image: ${buffer.length} bytes`);
   ```

3. **Image Analysis**
   ```javascript
   const metadata = await sharp(buffer).metadata();
   console.log(`Image dimensions: ${metadata.width}x${metadata.height}`);
   ```

4. **AI Detection**
   ```javascript
   const persons = await detectPersonsIntelligently(processedBuffer);
   const objects = await detectObjectsIntelligently(processedBuffer, imageDimensions);
   console.log(`Detected ${persons.length} persons and ${objects.length} objects`);
   ```

5. **Crop Generation**
   ```javascript
   const cropResult = createIntelligentCrop(persons, objects, imageDimensions);
   console.log(`Generated crop: ${cropResult.width}x${cropResult.height} at (${cropResult.x}, ${cropResult.y})`);
   ```

## 📤 **Output Format**

The Lambda returns this response:

```json
{
  "statusCode": 200,
  "body": "{
    \"success\": true,
    \"crop\": {
      \"left\": 1234,
      \"top\": 567,
      \"width\": 2000,
      \"height\": 1500,
      \"x\": 1234,
      \"y\": 567
    },
    \"metadata\": {
      \"strategy\": \"optimal\",
      \"headPosition\": 0.08,
      \"personCount\": 2,
      \"objectCount\": 1,
      \"processingTimeMs\": 2341,
      \"originalDimensions\": {\"width\": 4000, \"height\": 3000},
      \"cropRatio\": 0.75
    },
    \"detection\": {
      \"persons\": [...],
      \"objects\": [...]
    }
  }"
}
```

## 🧪 **Testing Input Examples**

### **Test Command 1: Basic Test**
```bash
aws lambda invoke \
  --function-name intelligent-photo-cropper \
  --payload '{"bucket":"rkoriginals","key":"test/sample.jpg"}' \
  test-output.json
```

### **Test Command 2: Real Image**
```bash
aws lambda invoke \
  --function-name intelligent-photo-cropper \
  --payload '{"bucket":"rkoriginals","key":"Dev/2024-25/e0209_s0024_oystermouth/DSC02399.JPG"}' \
  test-output.json
```

### **Test Command 3: Group Photo**
```bash
aws lambda invoke \
  --function-name intelligent-photo-cropper \
  --payload '{"bucket":"rkoriginals","key":"Dev/2024-25/e0209_s0024_oystermouth/group_001.JPG"}' \
  test-output.json
```

## 🔍 **Input Validation**

The Lambda validates input and handles errors:

```javascript
// Missing bucket or key
if (!bucket || !key) {
  return {
    statusCode: 400,
    body: JSON.stringify({
      success: false,
      error: "Missing bucket or key in event",
      crop: { left: 0, top: 0, width: 0, height: 0 }
    })
  };
}

// S3 access error
try {
  const response = await s3Client.send(getObjectCommand);
} catch (error) {
  return {
    statusCode: 500,
    body: JSON.stringify({
      success: false,
      error: `S3 access failed: ${error.message}`,
      crop: { left: 0, top: 0, width: 0, height: 0 }
    })
  };
}
```

## 📊 **Input Processing Timeline**

```
0ms    - Lambda invoked with {bucket, key}
100ms  - Input validated
200ms  - S3 image download started
800ms  - Image downloaded and processed
1200ms - Rekognition face detection
1500ms - Rekognition person detection
1800ms - Rekognition object detection
2000ms - Crop strategies executed
2200ms - Best crop selected
2300ms - Response returned
```

## 🎯 **Key Points**

1. **Simple Input**: Just bucket and key
2. **Automatic Processing**: Downloads, analyzes, and crops
3. **Multiple Strategies**: Tries different approaches
4. **Quality Scoring**: Picks the best result
5. **Error Handling**: Always returns something
6. **Fast Processing**: 2-4 seconds total
7. **Detailed Output**: Includes metadata and detection info

The Lambda function is designed to be simple to invoke but intelligent in processing!
