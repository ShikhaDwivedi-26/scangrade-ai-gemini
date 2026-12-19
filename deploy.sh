#!/usr/bin/env bash
# Deploy ScanGrade AI to Google Cloud Run.
# Usage:  ./deploy.sh   (reads .env.deploy if present, otherwise your shell variables)
# Needs:  gcloud CLI signed in (gcloud auth login) with Owner or Editor on the project.
set -euo pipefail

if [ -f .env.deploy ]; then set -a; . ./.env.deploy; set +a; fi

: "${FIREBASE_PROJECT_ID:?Set FIREBASE_PROJECT_ID}"
: "${FIREBASE_WEB_API_KEY:?Set FIREBASE_WEB_API_KEY}"
: "${FIREBASE_APP_ID:?Set FIREBASE_APP_ID}"
REGION="${REGION:-asia-south1}"
SERVICE="${SERVICE:-scangrade-ai}"
BUCKET="${FIREBASE_STORAGE_BUCKET:-${FIREBASE_PROJECT_ID}.firebasestorage.app}"
AUTH_DOMAIN="${FIREBASE_AUTH_DOMAIN:-${FIREBASE_PROJECT_ID}.firebaseapp.com}"
MODEL="${GEMINI_MODEL:-gemini-3.8-flash}"

gcloud config set project "$FIREBASE_PROJECT_ID"

echo "==> Enabling APIs"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com firestore.googleapis.com storage.googleapis.com

echo "==> Storing the Gemini API key in Secret Manager"
if ! gcloud secrets describe gemini-api-key >/dev/null 2>&1; then
  : "${GEMINI_API_KEY:?Set GEMINI_API_KEY the first time you deploy}"
  printf '%s' "$GEMINI_API_KEY" | gcloud secrets create gemini-api-key --data-file=-
elif [ -n "${GEMINI_API_KEY:-}" ]; then
  printf '%s' "$GEMINI_API_KEY" | gcloud secrets versions add gemini-api-key --data-file=-
fi

PROJECT_NUMBER=$(gcloud projects describe "$FIREBASE_PROJECT_ID" --format='value(projectNumber)')
SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
echo "==> Granting the Cloud Run service account ($SA) access to Firestore, Storage and the secret"
for ROLE in roles/datastore.user roles/storage.objectAdmin roles/secretmanager.secretAccessor; do
  gcloud projects add-iam-policy-binding "$FIREBASE_PROJECT_ID" --member="serviceAccount:$SA" --role="$ROLE" --condition=None >/dev/null
done

echo "==> Building and deploying with Cloud Build (about 3-5 minutes)"
gcloud run deploy "$SERVICE" \
  --source . \
  --region "$REGION" \
  --allow-unauthenticated \
  --memory 1Gi --cpu 1 --timeout 300 --concurrency 20 --max-instances 5 \
  --set-secrets GEMINI_API_KEY=gemini-api-key:latest \
  --set-env-vars "FIREBASE_PROJECT_ID=${FIREBASE_PROJECT_ID},FIREBASE_STORAGE_BUCKET=${BUCKET},FIREBASE_WEB_API_KEY=${FIREBASE_WEB_API_KEY},FIREBASE_AUTH_DOMAIN=${AUTH_DOMAIN},FIREBASE_APP_ID=${FIREBASE_APP_ID},GEMINI_MODEL=${MODEL}"

URL=$(gcloud run services describe "$SERVICE" --region "$REGION" --format='value(status.url)')
echo
echo "Deployed: $URL"
echo "IMPORTANT: add ${URL#https://} under Firebase Console > Authentication > Settings > Authorized domains,"
echo "or sign-in will fail with auth/unauthorized-domain."
