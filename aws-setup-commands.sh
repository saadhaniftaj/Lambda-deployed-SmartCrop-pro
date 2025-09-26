#!/bin/bash

# AWS Setup Commands for Intelligent Photo Cropper
# Run these commands in AWS CloudShell or your local AWS CLI environment

echo "🚀 Setting up Intelligent Photo Cropper on AWS..."

# Configuration
FUNCTION_NAME="intelligent-photo-cropper"
ROLE_NAME="lambda-photo-cropper-role"
POLICY_NAME="PhotoCropperPolicy"
BUCKET_NAME="rkoriginals"
REGION="eu-west-2"

# Step 1: Create IAM Role for Lambda
echo "📋 Step 1: Creating IAM Role..."
aws iam create-role \
  --role-name $ROLE_NAME \
  --assume-role-policy-document '{
    "Version": "2012-10-17",
    "Statement": [
      {
        "Effect": "Allow",
        "Principal": {
          "Service": "lambda.amazonaws.com"
        },
        "Action": "sts:AssumeRole"
      }
    ]
  }'

# Step 2: Create Custom Policy for Photo Cropper
echo "📋 Step 2: Creating Custom Policy..."
aws iam put-role-policy \
  --role-name $ROLE_NAME \
  --policy-name $POLICY_NAME \
  --policy-document '{
    "Version": "2012-10-17",
    "Statement": [
      {
        "Effect": "Allow",
        "Action": [
          "s3:GetObject"
        ],
        "Resource": "arn:aws:s3:::'$BUCKET_NAME'/*"
      },
      {
        "Effect": "Allow",
        "Action": [
          "rekognition:DetectFaces",
          "rekognition:DetectLabels"
        ],
        "Resource": "*"
      },
      {
        "Effect": "Allow",
        "Action": [
          "logs:CreateLogGroup",
          "logs:CreateLogStream",
          "logs:PutLogEvents"
        ],
        "Resource": "arn:aws:logs:*:*:*"
      }
    ]
  }'

# Step 3: Attach Basic Execution Role
echo "📋 Step 3: Attaching Basic Execution Role..."
aws iam attach-role-policy \
  --role-name $ROLE_NAME \
  --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole

# Step 4: Wait for role to be ready
echo "⏳ Waiting for IAM role to be ready..."
sleep 10

# Step 5: Get Account ID for role ARN
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
ROLE_ARN="arn:aws:iam::${ACCOUNT_ID}:role/${ROLE_NAME}"

echo "📋 Step 4: Creating Lambda function..."
aws lambda create-function \
  --function-name $FUNCTION_NAME \
  --runtime nodejs18.x \
  --role $ROLE_ARN \
  --handler enhanced-cropper.handler \
  --zip-file fileb://cropper-lambda.zip \
  --timeout 60 \
  --memory-size 512 \
  --environment Variables='{
    "AWS_REGION":"'$REGION'",
    "TARGET_HEAD_POSITION":"0.08",
    "MIN_HEAD_POSITION":"0.05",
    "MAX_HEAD_POSITION":"0.15",
    "PERSON_CONFIDENCE_THRESHOLD":"0.7",
    "FACE_CONFIDENCE_THRESHOLD":"0.8"
  }' \
  --description "Intelligent school photo cropper with multi-strategy approach"

# Step 6: Add invoke permission for Laravel
echo "📋 Step 5: Adding invoke permission..."
aws lambda add-permission \
  --function-name $FUNCTION_NAME \
  --statement-id "laravel-invoke-permission" \
  --action "lambda:InvokeFunction" \
  --principal "arn:aws:iam::${ACCOUNT_ID}:root"

# Step 7: Create CloudWatch Log Group
echo "📋 Step 6: Creating CloudWatch Log Group..."
aws logs create-log-group \
  --log-group-name "/aws/lambda/${FUNCTION_NAME}" \
  --region $REGION

# Step 8: Set up CloudWatch Alarms
echo "📋 Step 7: Setting up CloudWatch Alarms..."

# Error rate alarm
aws cloudwatch put-metric-alarm \
  --alarm-name "${FUNCTION_NAME}-High-Error-Rate" \
  --alarm-description "Lambda function has high error rate" \
  --metric-name Errors \
  --namespace AWS/Lambda \
  --statistic Sum \
  --period 300 \
  --threshold 5 \
  --comparison-operator GreaterThanThreshold \
  --dimensions Name=FunctionName,Value=$FUNCTION_NAME \
  --evaluation-periods 2

# Duration alarm
aws cloudwatch put-metric-alarm \
  --alarm-name "${FUNCTION_NAME}-High-Duration" \
  --alarm-description "Lambda function taking too long" \
  --metric-name Duration \
  --namespace AWS/Lambda \
  --statistic Average \
  --period 300 \
  --threshold 10000 \
  --comparison-operator GreaterThanThreshold \
  --dimensions Name=FunctionName,Value=$FUNCTION_NAME \
  --evaluation-periods 2

# Step 9: Test the function
echo "📋 Step 8: Testing the function..."
aws lambda invoke \
  --function-name $FUNCTION_NAME \
  --payload '{"bucket":"'$BUCKET_NAME'","key":"test/sample-image.jpg"}' \
  test-output.json

echo "✅ Setup complete!"
echo "📊 Function ARN: arn:aws:lambda:${REGION}:${ACCOUNT_ID}:function:${FUNCTION_NAME}"
echo "🔗 Test output saved to: test-output.json"
echo ""
echo "📝 Next steps:"
echo "1. Upload test images to s3://${BUCKET_NAME}/test/"
echo "2. Test with real images using the invoke command"
echo "3. Monitor CloudWatch logs for any issues"
echo "4. Adjust configuration parameters as needed"
echo ""
echo "🧪 Test command:"
echo "aws lambda invoke --function-name $FUNCTION_NAME --payload '{\"bucket\":\"$BUCKET_NAME\",\"key\":\"path/to/your/image.jpg\"}' test-output.json"
