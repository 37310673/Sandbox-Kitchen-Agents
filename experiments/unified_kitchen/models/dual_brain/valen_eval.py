"""One learned-controller pass for each frozen planner without co-loading two LMs on the GPU."""
import sys
from pathlib import Path
from hybrid import evaluate
from valen_skill import Valen,finalize,load_rows
from deepseek_client import dump

def main(size):
    net=Valen(size)
    stage=finalize(net,load_rows("train"),load_rows("validation"))
    net.model.eval()
    net.enable_eval_cache(stage)
    from skill_validation import validate_controller
    validate_controller("valen-"+size,net)
    remaining={}
    for brain in ("deepseek","qwen35"):
        remaining[brain]=evaluate(brain,"valen-"+size,net)
    dump(net.out/"eval_remaining.json",remaining)

if __name__=="__main__":main(sys.argv[1])
