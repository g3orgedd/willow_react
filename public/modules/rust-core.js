/* Transport only. The algorithms execute in the Rust WebAssembly module. */
(function (root) {
  'use strict';
  async function createGlyphRust(bytesOrResponse) {
    const bytes = bytesOrResponse instanceof Response ? await bytesOrResponse.arrayBuffer() : bytesOrResponse;
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const api = instance.exports;
    const encoder = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });
    for (const name of ['memory', 'glyph_alloc', 'glyph_dealloc', 'glyph_call']) {
      if (!api[name]) throw new Error(`Invalid Glyph Rust module: missing ${name}`);
    }
    const invoke = serialized => {
        const input = encoder.encode(serialized);
        const ptr = api.glyph_alloc(input.length);
        if (!ptr) throw new Error('Glyph Rust request exceeds memory limit.');
        let outputPtr = 0, outputLen = 0;
        try {
          new Uint8Array(api.memory.buffer, ptr, input.length).set(input);
          const packed = api.glyph_call(ptr, input.length);
          outputPtr = Number(packed & 0xffffffffn);
          outputLen = Number(packed >> 32n);
          const response = JSON.parse(decoder.decode(new Uint8Array(api.memory.buffer, outputPtr, outputLen)));
          if (!response.ok) throw new Error(response.error || 'Glyph Rust operation failed.');
          return response.result;
        } finally {
          if (outputPtr) api.glyph_dealloc(outputPtr, outputLen);
          api.glyph_dealloc(ptr, input.length);
        }
    };
    const call = (method, args = {}) => invoke(JSON.stringify({ method, args }));
    // XML and editor models contain BSTR text. serde_json accepts scalar Unicode
    // only; this transport maps lone UTF16 units to unused scalar characters and
    // reverses the mapping on the result. Raw ClSt/encoder arithmetic continues
    // to use explicit numeric code-unit arrays through call().
    const callUtf16 = (method, args = {}) => {
      const serialized = JSON.stringify({ method, args });
      // Validation can create a lone unit in an expected-value diagnostic even
      // when every input string is valid Unicode, by selecting one half of it.
      const sourceSelections = method.startsWith('validation.');
      if (!/\\u[dD][89a-fA-F]/.test(serialized) && !(sourceSelections && /[\uD800-\uDBFF][\uDC00-\uDFFF]/.test(serialized))) return invoke(serialized);
      const request = JSON.parse(serialized), used = new Set(), lone = new Set(), strings = [], pairs = new Map();
      const scanText = text => {
        strings.push(text);
        for (let index = 0; index < text.length; index++) {
          const unit = text.charCodeAt(index); used.add(unit);
          if (unit >= 0xD800 && unit <= 0xDBFF) {
            const next = text.charCodeAt(index + 1);
            if (next >= 0xDC00 && next <= 0xDFFF) {
              used.add(next); index++;
              if (!pairs.has(unit)) pairs.set(unit,new Set());
              if (!pairs.has(next)) pairs.set(next,new Set());
              pairs.get(unit).add(next); pairs.get(next).add(unit);
              if(sourceSelections){lone.add(unit);lone.add(next);}
            }
            else lone.add(unit);
          } else if (unit >= 0xDC00 && unit <= 0xDFFF) lone.add(unit);
        }
      };
      const inspect = value => {
        if (typeof value === 'string') scanText(value);
        else if (Array.isArray(value)) value.forEach(inspect);
        else if (value && typeof value === 'object') for (const [key,item] of Object.entries(value)) { scanText(key); inspect(item); }
      };
      inspect(request);
      if (!lone.size) return invoke(serialized);
      // A later source-field slice may split a valid pair. Encode the connected
      // pair units together so every native selection still counts UTF16 units
      // and can compare the resulting half with already prepared BSTR data.
      const pending = [...lone];
      for (let index=0;index<pending.length;index++) for(const unit of pairs.get(pending[index])||[]) {
        if(!lone.has(unit)){lone.add(unit);pending.push(unit);}
      }
      const forward = new Map(), reverse = new Map();
      const available = function* () {
        for (const [start,end] of [[0xE000,0xF8FF],[0x100,0xD7FF],[0xF900,0xFFFD]]) for (let unit=start;unit<=end;unit++) {
          const character=String.fromCharCode(unit);
          if (!used.has(unit) && character.trim() && character.toLowerCase()===character && character.toUpperCase()===character) yield character;
        }
        // This branch is needed only when the input occupies every usable BMP
        // scalar. XML writers still preserve an unused supplementary scalar.
        for(let code=0xF0000;code<=0x10FFFD;code++) {
          if((code&0xFFFF)>=0xFFFE)continue;
          const character=String.fromCodePoint(code);
          if(!strings.some(text=>text.includes(character)))yield character;
        }
      }();
      for (const unit of lone) {
        const character=available.next().value;
        if(character===undefined)throw new Error('No reversible UTF16 transport symbol is available.');
        forward.set(unit,character);reverse.set(character,String.fromCharCode(unit));
      }
      const encodeText = text => {
        let result='';
        for(let index=0;index<text.length;index++) {
          const unit=text.charCodeAt(index);
          if(unit>=0xD800&&unit<=0xDBFF&&text.charCodeAt(index+1)>=0xDC00&&text.charCodeAt(index+1)<=0xDFFF&&!forward.has(unit))result+=text[index]+text[++index];
          else result+=forward.get(unit)||text[index];
        }
        return result;
      };
      const decodeText = text => Array.from(text,character=>reverse.get(character)||character).join('');
      const transform = (value, text) => {
        if(typeof value==='string')return text(value);
        if(Array.isArray(value))return value.map(item=>transform(item,text));
        if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[text(key),transform(item,text)]));
        return value;
      };
      try { return transform(invoke(JSON.stringify(transform(request,encodeText))),decodeText); }
      catch(error){error.message=decodeText(error.message);throw error;}
    };
    return Object.freeze({
      call, callUtf16,
    });
  }
  root.createGlyphRust = createGlyphRust;
})(globalThis);
