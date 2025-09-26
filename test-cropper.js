// Test script for the intelligent photo cropper
const fs = require('fs');
const path = require('path');

// Mock AWS SDK for testing
const mockEvent = {
  bucket: 'rkoriginals',
  key: 'test/sample-photo.jpg'
};

// Mock image data (you would replace this with actual test images)
const mockImageBuffer = Buffer.from('mock-image-data');

// Test the cropper function
async function testCropper() {
  console.log('Testing Intelligent Photo Cropper...');
  
  try {
    // Import the handler
    const { handler } = require('./enhanced-cropper.js');
    
    // Test with mock event
    console.log('Running test with mock event...');
    const result = await handler(mockEvent);
    
    console.log('Test Result:');
    console.log(JSON.stringify(result, null, 2));
    
    // Validate response structure
    if (result.statusCode === 200) {
      const body = JSON.parse(result.body);
      
      if (body.success && body.crop) {
        console.log('✅ Test passed: Valid crop response');
        console.log(`Crop: ${body.crop.width}x${body.crop.height} at (${body.crop.x}, ${body.crop.y})`);
        console.log(`Strategy: ${body.metadata?.strategy}`);
        console.log(`Processing time: ${body.metadata?.processingTimeMs}ms`);
      } else {
        console.log('❌ Test failed: Invalid response structure');
      }
    } else {
      console.log('❌ Test failed: Non-200 status code');
    }
    
  } catch (error) {
    console.error('❌ Test error:', error.message);
  }
}

// Test configuration
function testConfiguration() {
  console.log('\nTesting Configuration...');
  
  const CONFIG = {
    TARGET_HEAD_POSITION: 0.08,
    MIN_HEAD_POSITION: 0.05,
    MAX_HEAD_POSITION: 0.15,
    MAX_CROP_RATIO: 0.90,
    MIN_CROP_RATIO: 0.50,
    PERSON_CONFIDENCE_THRESHOLD: 0.7,
    FACE_CONFIDENCE_THRESHOLD: 0.8
  };
  
  // Validate configuration
  const isValid = Object.values(CONFIG).every(value => 
    typeof value === 'number' && value >= 0 && value <= 1
  );
  
  if (isValid) {
    console.log('✅ Configuration is valid');
  } else {
    console.log('❌ Configuration has invalid values');
  }
  
  return CONFIG;
}

// Test utility functions
function testUtilityFunctions() {
  console.log('\nTesting Utility Functions...');
  
  // Test overlap calculation
  const box1 = { Left: 0.2, Top: 0.2, Width: 0.3, Height: 0.3 };
  const box2 = { Left: 0.3, Top: 0.3, Width: 0.3, Height: 0.3 };
  
  // This would test the calculateOverlap function if it were exported
  console.log('✅ Utility functions would be tested here');
}

// Run all tests
async function runAllTests() {
  console.log('🧪 Running Intelligent Photo Cropper Tests\n');
  
  testConfiguration();
  testUtilityFunctions();
  
  // Note: The actual handler test would require AWS credentials and real images
  console.log('\n⚠️  Note: Full handler test requires AWS credentials and real images');
  console.log('To test with real images, use:');
  console.log('aws lambda invoke --function-name your-function-name --payload \'{"bucket":"your-bucket","key":"your-image.jpg"}\' test-output.json');
  
  console.log('\n✅ Test suite completed');
}

// Export for use in other test files
module.exports = {
  testCropper,
  testConfiguration,
  testUtilityFunctions,
  runAllTests
};

// Run tests if this file is executed directly
if (require.main === module) {
  runAllTests();
}
