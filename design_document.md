# BirdSense AI - System Design Document

## 1. Overview
BirdSense AI is a full-stack web application designed to detect and identify bird species from audio recordings. It supports both static file uploads and real-time live microphone recording. The application leverages the BirdNET machine learning model for audio inference and enriches detections with taxonomy data from GBIF and Wikipedia.

---

## 2. Architecture Diagram

```mermaid
graph TD
    subgraph Frontend [React Frontend - Vite]
        UI[User Interface - Material UI]
        Hooks[Custom Hooks: useLiveRecording]
        API[API Client: birdApi.ts]
    end

    subgraph Backend [FastAPI Backend]
        Router[API Routers]
        Analyzer[BirdNET Analyzer Singleton]
        Services[Services Layer]
        
        subgraph ExternalAPIs [External APIs]
            GBIF[GBIF Taxonomy]
            Wiki[Wikipedia Summary & Images]
        end
    end
    
    UI --> Hooks
    Hooks --> API
    API -- HTTP POST /analyze --> Router
    API -- HTTP GET /species/info --> Router
    Router --> Services
    
    Services -- ML Inference --> Analyzer
    Services -- Async Fetch --> ExternalAPIs
```

---

## 3. Tech Stack

### Frontend
- **Framework**: React 18 with TypeScript
- **Build Tool**: Vite
- **Styling**: Material UI (MUI) @mui/material
- **Audio Processing**: Web Audio API (MediaRecorder)

### Backend
- **Framework**: FastAPI (Python 3.12+)
- **Server**: Uvicorn
- **Machine Learning**: BirdNET (via `birdnetlib`)
- **Audio Preprocessing**: `librosa`, `soundfile`, `noisereduce`

---

## 4. Key Components

### 4.1. Backend Services
- **`BirdNetService`**: Handles the core logic for processing audio files. It manages file validation, saving uploads, applying optional CPU-based denoising, running BirdNET inference, and orchestrating metadata enrichment.
- **`BirdInfoService`**: Responsible for fetching and caching taxonomic and descriptive data for detected species from external sources (GBIF API and Wikipedia API).
- **`BirdNetAnalyzerSingleton`**: Ensures that the BirdNET machine learning model is loaded into memory only once during application startup (via FastAPI lifespan events), preventing the high overhead of loading the model on every request.

### 4.2. Frontend Features
- **Live Recording (`useLiveRecording` hook)**: Captures microphone audio using the browser's `MediaRecorder`. It segments audio into 3-second overlapping chunks and sends them to the backend for real-time analysis using `fastMode`. Browser-native noise suppression is enabled by default.
- **File Upload (`Upload.tsx`)**: Allows users to upload pre-recorded audio files (.wav, .mp3, etc.) for full-file analysis.
- **History (`History.tsx`)**: Displays past detections stored locally.

---

## 5. Core Workflows

### 5.1. Real-Time Live Detection Workflow
To minimize latency (targeting < 2 seconds), the live recording workflow follows a highly optimized path:
1. **Audio Capture**: The frontend captures microphone input and slices it into 3-second chunks.
2. **Fast Mode Request**: The chunk is sent to `POST /api/v1/analyze/` with `fast_mode=True`.
3. **Inference**: The backend runs the audio through the loaded BirdNET model.
4. **Instant Response**: The backend returns the raw detection (scientific name, confidence, timestamps) immediately to the frontend.
5. **Background Hydration**: The backend kicks off a background task to fetch species metadata from GBIF/Wikipedia and caches it.
6. **Lazy Loading**: The frontend displays the detection instantly and lazily requests rich metadata via `GET /api/v1/species/info/{scientific_name}` if needed.

### 5.2. File Upload Workflow
1. **Upload**: User selects a file and optionally enables CPU denoising.
2. **Analysis**: The backend saves the file, applies `noisereduce` (if requested), and runs BirdNET inference.
3. **Synchronous Hydration**: The backend awaits metadata from GBIF and Wikipedia for all unique species detected before returning the response.
4. **Display**: The frontend renders the complete list of detections with images and descriptions.

---

## 6. API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/v1/analyze/` | Analyzes an uploaded audio file. Accepts form data (`file`, `lat`, `lon`, `denoise`, `fast_mode`). |
| `GET` | `/api/v1/species/info/{scientific_name}` | Retrieves detailed taxonomic and Wikipedia information for a specific species. |
| `GET` | `/api/v1/health` | Simple health check endpoint. |

---

## 7. Data Models

### `BirdDetection` Schema
```python
class BirdDetection(BaseModel):
    common_name: str
    scientific_name: str
    confidence: float
    start_time: float
    end_time: float
    image_url: str | None
    description: str | None
    order: str | None
    family: str | None
    gbif_taxon_key: int | None
    iucn_category: str | None
```

---

## 8. Audio Processing Logic

The core intelligence of BirdSense AI lies in its audio processing and inference pipeline, which operates on the backend within `BirdNetService`:

### 8.1. Preprocessing and Denoising
1. **Audio Decoding**: The incoming audio chunk (typically WebM or MP4 from the browser) is temporarily saved to disk and loaded into memory using `librosa.load(..., sr=None)`, which utilizes `soundfile` and `audioread` under the hood.
2. **Spectral Noise Reduction**: If the `denoise` flag is enabled (default for file uploads, disabled for live fast-mode), the application uses the `noisereduce` library. It computes a Short-Time Fourier Transform (STFT) and applies stationary noise reduction to remove background static before inference.

### 8.2. BirdNET Model Inference
1. **Model Singleton**: The BirdNET machine learning model is loaded into memory only once globally (`BirdNetAnalyzerSingleton`) to eliminate repetitive model loading latency.
2. **Chunk Analysis**: The audio (either processed or raw) is passed to `birdnetlib.Recording`. BirdNET inherently analyzes audio by breaking it into overlapping 3-second segments.
3. **Location Filtering**: If latitude and longitude coordinates are provided by the user's browser, BirdNET applies geographical filters to narrow down the probability of detected species.

### 8.3. Post-Processing & Filtering
Not all sounds detected by BirdNET are birds. The model is trained to recognize environmental noises to prevent false positives.
- **Confidence Threshold**: The service filters out any detections falling below the configured confidence score (`settings.MIN_CONFIDENCE`, default: `0.5`).
- **Noise Class Rejection**: The backend maintains a strict list of non-bird `NOISE_CLASSES` (e.g., "Human vocal", "Siren", "Engine", "Silence", "Dog", "Rain"). Detections matching these classes are stripped from the final results before metadata enrichment begins.

---

## 9. BirdNET Engine Details
BirdNET is a deep neural network developed by the K. Lisa Yang Center for Conservation Bioacoustics at the Cornell Lab of Ornithology and Chemnitz University of Technology.
- **Model Architecture**: Based on ResNet (Residual Neural Networks), optimized for audio spectrogram classification.
- **Input Representation**: Raw audio is transformed into Mel-scale spectrograms before being passed to the model.
- **Species Coverage**: Capable of identifying over 6,000 of the world's most common bird species by ear.
- **Library Integration**: BirdSense AI interfaces with BirdNET using the `birdnetlib` Python wrapper, which provides a high-level API to handle the TFLite (TensorFlow Lite) model execution efficiently on the CPU.

---

## 10. Live Processing Workflow

Below is the sequence diagram illustrating the optimized "Fast Mode" live recording analysis workflow, demonstrating how latency is minimized by decoupling inference from external metadata requests.

```mermaid
sequenceDiagram
    participant Mic as User Microphone
    participant React as Frontend (React)
    participant FastAPI as Backend (FastAPI)
    participant BirdNET as BirdNET (ML Model)
    participant GBIF as GBIF / Wikipedia APIs
    
    Mic->>React: Captures Audio
    React->>React: Buffers 3-second chunk
    React->>FastAPI: POST /api/v1/analyze/ (fast_mode=True)
    FastAPI->>BirdNET: Runs Inference on Audio Chunk
    BirdNET-->>FastAPI: Returns Raw Detections & Confidences
    FastAPI-->>React: HTTP 200 OK (Raw Detections)
    
    Note over React: UI instantly displays<br/>species name & confidence
    
    par Background Hydration
        FastAPI->>GBIF: Fetch Metadata & Images
        GBIF-->>FastAPI: Returns Taxonomy & Images
        FastAPI->>FastAPI: Caches Species Metadata
    end
    
    opt Lazy Load Details
        React->>FastAPI: GET /api/v1/species/info/{name}
        FastAPI-->>React: Returns Cached Metadata & Image URLs
        React->>React: Updates UI with Image
    end
```

---

## 11. Deployment and Containerization

BirdSense AI is fully containerized using Docker, enabling simple deployment on any Docker-compatible infrastructure (e.g., Hugging Face Spaces, AWS ECS, Render, or a VPS).

### Docker Multi-Stage Build
The `Dockerfile` employs a 3-stage build process to keep the final image size small and secure:
1. **Frontend Builder (`node:20-slim`)**: Installs NPM dependencies and builds the Vite/React application into static files.
2. **Backend Requirements (`python:3.12-slim`)**: Compiles Python dependencies into wheels.
3. **Final Production Image (`python:3.12-slim`)**:
   - Installs system dependencies (`ffmpeg` for audio processing).
   - Installs pre-compiled Python wheels.
   - Copies the FastAPI backend code.
   - Copies the built frontend static files from the `frontend-builder` stage into the backend's `/app/static` directory to be served by FastAPI.
   - Exposes Port `7860` (standard for Hugging Face Spaces).

### Docker Compose
A `docker-compose.yml` is provided for local development and simplified orchestration:
- Automatically maps the local port to the container's `7860` port.
- Loads environment variables from the `.env` file (e.g., `DATABASE_URL`).
- Includes a periodic healthcheck (`curl -f http://localhost:7860/api/v1/health`) to ensure the container is responsive.
