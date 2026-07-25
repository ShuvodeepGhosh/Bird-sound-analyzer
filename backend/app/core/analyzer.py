import logging
import threading
from birdnetlib.analyzer import Analyzer

logger = logging.getLogger("birdsense.core.analyzer")

class BirdNetAnalyzerSingleton:
    _instance = None
    _init_lock = threading.Lock()
    
    @classmethod
    def get_instance(cls):
        with cls._init_lock:
            if cls._instance is None:
                logger.info("Initializing global BirdNET Analyzer (loading model into memory...)")
                cls._instance = Analyzer()
            return cls._instance

# Lock to ensure only one thread runs TFLite inference at a time
_inference_lock = threading.Lock()

def get_analyzer() -> Analyzer:
    """Returns the singleton instance of the BirdNET Analyzer."""
    return BirdNetAnalyzerSingleton.get_instance()

def get_inference_lock() -> threading.Lock:
    """Returns the lock used to synchronize inference execution."""
    return _inference_lock
