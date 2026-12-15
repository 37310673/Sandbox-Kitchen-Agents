"""Text-only inference from the registered local Qwen checkpoints on one GPU."""
import argparse
import json
import sys
from time import perf_counter
from brain import HERE, run_set
sys.path.insert(0,str(HERE.parent/"language_kitchen"))
from prompt_backends import checkpoint

def make_local(actor, schema_for_messages=None):
    import torch
    from transformers import AutoTokenizer
    spec,path,identity=checkpoint("qwen4_35b_ms" if actor=="qwen35" else "qwen35_4b")
    tok=AutoTokenizer.from_pretrained(path,local_files_only=True)
    if actor=="qwen35":
        from vllm import LLM,SamplingParams
        runtime=dict(spec["vllm_kwargs"],kv_cache_memory_bytes=536870912,max_model_len=2048,
                     max_num_seqs=1,max_num_batched_tokens=1024,limit_mm_per_prompt={"image":0,"video":0})
        model=LLM(model=str(path),tokenizer=str(path),tensor_parallel_size=1,**runtime)
        params=SamplingParams(temperature=0,max_tokens=300)
    else:
        from transformers import AutoModelForImageTextToText
        model=AutoModelForImageTextToText.from_pretrained(path,dtype=torch.bfloat16,device_map={"":"cuda:0"},
                                                          low_cpu_mem_usage=True,local_files_only=True).eval()
    def predict(messages):
        start=perf_counter()
        ids=tok.apply_chat_template(messages,tokenize=True,add_generation_prompt=True,enable_thinking=False)
        if hasattr(ids,"keys"):ids=ids["input_ids"]
        if actor=="qwen35":
            sampling=params
            if schema_for_messages is not None:
                from vllm.sampling_params import StructuredOutputsParams
                sampling=SamplingParams(temperature=0,max_tokens=300,
                    structured_outputs=StructuredOutputsParams(json=schema_for_messages(messages)))
            row=model.generate([{"prompt_token_ids":list(ids)}],sampling,use_tqdm=False)[0].outputs[0]
            answer,n=row.text,len(row.token_ids)
        else:
            x=torch.tensor([ids],device="cuda")
            with torch.inference_mode():
                out=model.generate(input_ids=x,attention_mask=torch.ones_like(x),do_sample=False,max_new_tokens=300)
            gen=out[0,len(ids):].tolist()
            answer,n=tok.decode(gen,skip_special_tokens=True),len(gen)
        return dict(text=answer,model=identity,usage=dict(input_tokens=len(ids),output_tokens=n),
                    seconds=round(perf_counter()-start,6))
    return predict

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("actor",choices=["qwen35","qwen4b"])
    args=p.parse_args()
    local=make_local(args.actor)
    run_set(args.actor,"validation","native",local)
    for sp in ("test","hard"):
        for order in ("native","shuffled"):
            run_set(args.actor,sp,order,local)
