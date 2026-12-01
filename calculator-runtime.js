let loading;

async function loadCalculator(){
  const {instance}=await WebAssembly.instantiateStreaming(fetch('./calculators.wasm'));
  const wasm=instance.exports, encoder=new TextEncoder(), decoder=new TextDecoder();
  return function calculate(query){
    const bytes=encoder.encode(JSON.stringify(query));
    const ptr=wasm.input(bytes.length);
    new Uint8Array(wasm.memory.buffer,ptr,bytes.length).set(bytes);
    const size=wasm.run();
    const output=decoder.decode(new Uint8Array(wasm.memory.buffer,wasm.output(),size));
    const value=JSON.parse(output,(_,v)=>v?.$integer??v);
    if(value?.error)throw Error(value.error);
    return value;
  };
}

export function calculatorRuntime(){
  return loading??=loadCalculator().catch(error=>{loading=null;throw error;});
}
