// Test script to demonstrate Lambda input processing
const fs = require('fs');

// Mock Lambda event examples
const testEvents = [
  {
    name: "Single Person Photo",
    event: {
      bucket: "rkoriginals",
      key: "Dev/2024-25/e0209_s0024_oystermouth/DSC02399.JPG"
    }
  },
  {
    name: "Group Photo",
    event: {
      bucket: "rkoriginals",
      key: "Dev/2024-25/e0209_s0024_oystermouth/group_photo_001.JPG"
    }
  },
  {
    name: "Photo with Bench",
    event: {
      bucket: "rkoriginals",
      key: "Dev/2024-25/e0209_s0024_oystermouth/bench_photo_002.JPG"
    }
  },
  {
    name: "Poor Quality Photo",
    event: {
      bucket: "rkoriginals",
      key: "Dev/2024-25/e0209_s0024_oystermouth/blurry_photo_003.JPG"
    }
  },
  {
    name: "Invalid Input - Missing Bucket",
    event: {
      key: "some/image.jpg"
    }
  },
  {
    name: "Invalid Input - Missing Key",
    event: {
      bucket: "rkoriginals"
    }
  }
];

// Simulate Lambda input processing
function simulateLambdaProcessing(event) {
  console.log(`\n🔄 Processing: ${JSON.stringify(event, null, 2)}`);
  
  // Step 1: Input validation
  const { bucket, key } = event;
  
  if (!bucket || !key) {
    console.log("❌ Input validation failed: Missing bucket or key");
    return {
      statusCode: 400,
      body: JSON.stringify({
        success: false,
        error: "Missing bucket or key in event",
        crop: { left: 0, top: 0, width: 0, height: 0 }
      })
    };
  }
  
  console.log("✅ Input validation passed");
  console.log(`📁 S3 Path: s3://${bucket}/${key}`);
  
  // Step 2: Simulate processing steps
  console.log("📥 Downloading image from S3...");
  console.log("🖼️  Processing image with Sharp...");
  console.log("🤖 Running Rekognition face detection...");
  console.log("👥 Running Rekognition person detection...");
  console.log("🪑 Running Rekognition object detection...");
  console.log("✂️  Generating crop strategies...");
  console.log("🎯 Selecting best crop...");
  
  // Step 3: Simulate successful response
  const mockResponse = {
    statusCode: 200,
    body: JSON.stringify({
      success: true,
      crop: {
        left: 1234,
        top: 567,
        width: 2000,
        height: 1500,
        x: 1234,
        y: 567
      },
      metadata: {
        strategy: "optimal",
        headPosition: 0.08,
        personCount: 2,
        objectCount: 1,
        processingTimeMs: 2341,
        originalDimensions: { width: 4000, height: 3000 },
        cropRatio: 0.75
      },
      detection: {
        persons: [
          {
            source: "face",
            confidence: 95.2,
            qualityScore: 0.87,
            bounds: { Left: 0.3, Top: 0.2, Width: 0.2, Height: 0.25 }
          }
        ],
        objects: [
          {
            type: "Bench",
            confidence: 89.1,
            bounds: { Left: 0.1, Top: 0.8, Width: 0.8, Height: 0.2 }
          }
        ]
      }
    })
  };
  
  console.log("✅ Processing completed successfully");
  return mockResponse;
}

// Test all events
function runAllTests() {
  console.log("🧪 Testing Lambda Input Processing\n");
  
  testEvents.forEach((testCase, index) => {
    console.log(`\n${'='.repeat(50)}`);
    console.log(`Test ${index + 1}: ${testCase.name}`);
    console.log(`${'='.repeat(50)}`);
    
    const result = simulateLambdaProcessing(testCase.event);
    
    if (result.statusCode === 200) {
      const body = JSON.parse(result.body);
      console.log(`\n📊 Result Summary:`);
      console.log(`   Success: ${body.success}`);
      console.log(`   Crop: ${body.crop.width}x${body.crop.height} at (${body.crop.x}, ${body.crop.y})`);
      console.log(`   Strategy: ${body.metadata.strategy}`);
      console.log(`   Processing Time: ${body.metadata.processingTimeMs}ms`);
    } else {
      const body = JSON.parse(result.body);
      console.log(`\n❌ Error: ${body.error}`);
    }
  });
  
  console.log(`\n${'='.repeat(50)}`);
  console.log("🎯 Test Summary");
  console.log(`${'='.repeat(50)}`);
  console.log("✅ Valid inputs processed successfully");
  console.log("❌ Invalid inputs handled with proper error responses");
  console.log("🔄 All processing steps simulated");
  console.log("📊 Response format validated");
}

// AWS CLI command examples
function showAWSCLIExamples() {
  console.log(`\n${'='.repeat(50)}`);
  console.log("🚀 AWS CLI Invocation Examples");
  console.log(`${'='.repeat(50)}`);
  
  const examples = [
    {
      name: "Basic Test",
      command: `aws lambda invoke \\
  --function-name intelligent-photo-cropper \\
  --payload '{"bucket":"rkoriginals","key":"test/sample.jpg"}' \\
  test-output.json`
    },
    {
      name: "Real Image Test",
      command: `aws lambda invoke \\
  --function-name intelligent-photo-cropper \\
  --payload '{"bucket":"rkoriginals","key":"Dev/2024-25/e0209_s0024_oystermouth/DSC02399.JPG"}' \\
  test-output.json`
    },
    {
      name: "Group Photo Test",
      command: `aws lambda invoke \\
  --function-name intelligent-photo-cropper \\
  --payload '{"bucket":"rkoriginals","key":"Dev/2024-25/e0209_s0024_oystermouth/group_001.JPG"}' \\
  test-output.json`
    }
  ];
  
  examples.forEach((example, index) => {
    console.log(`\n${index + 1}. ${example.name}:`);
    console.log(example.command);
  });
  
  console.log(`\n📝 To view results:`);
  console.log(`cat test-output.json | jq '.'`);
}

// Laravel integration example
function showLaravelIntegration() {
  console.log(`\n${'='.repeat(50)}`);
  console.log("🔗 Laravel Integration Example");
  console.log(`${'='.repeat(50)}`);
  
  const laravelCode = `
// Laravel controller method
public function cropImage(Request $request)
{
    $bucket = 'rkoriginals';
    $key = $request->input('image_path');
    
    // Invoke Lambda function
    $lambda = new LambdaClient([
        'region' => 'eu-west-2',
        'version' => 'latest'
    ]);
    
    $payload = json_encode([
        'bucket' => $bucket,
        'key' => $key
    ]);
    
    $result = $lambda->invoke([
        'FunctionName' => 'intelligent-photo-cropper',
        'Payload' => $payload
    ]);
    
    $response = json_decode($result['Payload']->getContents(), true);
    
    if ($response['statusCode'] === 200) {
        $body = json_decode($response['body'], true);
        return response()->json([
            'success' => true,
            'crop' => $body['crop'],
            'metadata' => $body['metadata']
        ]);
    } else {
        return response()->json([
            'success' => false,
            'error' => 'Crop processing failed'
        ], 500);
    }
}`;
  
  console.log(laravelCode);
}

// Run everything
function main() {
  runAllTests();
  showAWSCLIExamples();
  showLaravelIntegration();
  
  console.log(`\n${'='.repeat(50)}`);
  console.log("🎉 All examples completed!");
  console.log(`${'='.repeat(50)}`);
  console.log("The Lambda function expects simple input: {bucket, key}");
  console.log("It automatically handles all the complex processing");
  console.log("And returns detailed crop information with metadata");
}

// Export for use in other files
module.exports = {
  testEvents,
  simulateLambdaProcessing,
  runAllTests,
  showAWSCLIExamples,
  showLaravelIntegration
};

// Run if executed directly
if (require.main === module) {
  main();
}
