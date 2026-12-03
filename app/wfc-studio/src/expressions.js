const OPERATORS = {'||':1,'&&':2,'==':3,'!=':3,'===':3,'!==':3,'<':4,'>':4,'<=':4,'>=':4,'+':5,'-':5,'*':6,'/':6,'%':6,'**':7,'^':7};
const CONSTANTS = {PI:Math.PI, E:Math.E, true:true, false:false};
const BUILTINS = {
  sin:Math.sin,cos:Math.cos,tan:Math.tan,abs:Math.abs,sqrt:Math.sqrt,pow:Math.pow,
  min:Math.min,max:Math.max,floor:Math.floor,ceil:Math.ceil,round:Math.round,exp:Math.exp,log:Math.log,
  clamp:(x,a=0,b=1)=>Math.max(a,Math.min(b,x)), mix:(a,b,t)=>a+(b-a)*t,
  step:(edge,x)=>Number(x>=edge), smoothstep:(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);}
};
const RESERVED = new Set(['__proto__','prototype','constructor']);

export function parseExpression(source) {
  if(typeof source!=='string'||!source.trim())throw new Error('Enter an expression.');
  if(source.length>1200)throw new Error('Keep each expression below 1,200 characters.');
  const tokens=[];
  let pos=0;
  while(pos<source.length){
    const rest=source.slice(pos), match=/^(\s+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_][A-Za-z0-9_]*|===|!==|\*\*|&&|\|\||==|!=|<=|>=|[+\-*/%^<>()!,?:])/.exec(rest);
    if(!match)throw new Error(`Unexpected character at position ${pos+1}.`);
    if(!/^\s/.test(match[0]))tokens.push(match[0]);
    pos+=match[0].length;
  }
  if(tokens.length>350)throw new Error('Expression is too complex.');
  let cursor=0,nodes=0;
  const take=()=>tokens[cursor++];
  const expect=t=>{if(take()!==t)throw new Error(`Expected '${t}'.`);};
  function expression(min=0,depth=0){
    if(depth>40||++nodes>300)throw new Error('Expression is too deeply nested.');
    const token=take();let left;
    if(token===undefined)throw new Error('Expression is incomplete.');
    if(['-','+','!'].includes(token))left={type:'unary',op:token,value:expression(7,depth+1)};
    else if(token==='('){left=expression(0,depth+1);expect(')');}
    else if(/^(?:\d|\.)/.test(token))left={type:'number',value:Number(token)};
    else if(/^[A-Za-z_]/.test(token)){
      if(RESERVED.has(token))throw new Error(`'${token}' is unavailable.`);
      if(tokens[cursor]==='('){take();const args=[];if(tokens[cursor]!==')'){do{args.push(expression(0,depth+1));if(tokens[cursor]!==',')break;take();}while(true);}expect(')');left={type:'call',name:token,args};}
      else left={type:'variable',name:token};
    }else throw new Error(`Unexpected '${token}'.`);
    while(OPERATORS[tokens[cursor]]>=min){
      const op=take(),priority=OPERATORS[op];
      left={type:'binary',op,left,right:expression(priority+(['**','^'].includes(op)?0:1),depth+1)};
    }
    if(min===0&&tokens[cursor]==='?'){take();const yes=expression(0,depth+1);expect(':');left={type:'conditional',test:left,yes,no:expression(0,depth+1)};}
    return left;
  }
  const tree=expression();
  if(cursor!==tokens.length)throw new Error(`Unexpected '${tokens[cursor]}'.`);
  return tree;
}

function noise(a=0,b=0,c=0,seed=0){
  const value=Math.sin(a*127.1+b*311.7+c*74.7+seed*19.19)*43758.5453123;
  return value-Math.floor(value);
}

export function evaluateExpression(tree,context={},functions=new Map()) {
  let calls=0;
  function run(node,scope,depth=0){
    if(++calls>2500||depth>35)throw new Error('Function recursion or expression complexity limit reached.');
    if(node.type==='number')return node.value;
    if(node.type==='variable'){
      if(Object.hasOwn(scope,node.name))return scope[node.name];
      if(Object.hasOwn(CONSTANTS,node.name))return CONSTANTS[node.name];
      throw new Error(`Unknown variable '${node.name}'.`);
    }
    if(node.type==='unary'){const v=run(node.value,scope,depth+1);return node.op==='!'?!v:node.op==='-'?-v:+v;}
    if(node.type==='conditional')return run(node.test,scope,depth+1)?run(node.yes,scope,depth+1):run(node.no,scope,depth+1);
    if(node.type==='call'){
      const args=node.args.map(arg=>run(arg,scope,depth+1));
      if(node.name==='noise')return noise(args[0],args[1],args[2],scope.seed||0);
      if(Object.hasOwn(BUILTINS,node.name))return BUILTINS[node.name](...args);
      const fn=functions.get(node.name);
      if(!fn)throw new Error(`Unknown function '${node.name}'.`);
      if(args.length!==fn.args.length)throw new Error(`${node.name} expects ${fn.args.length} arguments.`);
      const local={...scope};fn.args.forEach((name,i)=>local[name]=args[i]);
      return run(fn.tree,local,depth+1);
    }
    const a=run(node.left,scope,depth+1);
    if(node.op==='&&')return a&&run(node.right,scope,depth+1);
    if(node.op==='||')return a||run(node.right,scope,depth+1);
    const b=run(node.right,scope,depth+1);
    switch(node.op){
      case '+':return a+b;case '-':return a-b;case '*':return a*b;case '/':return a/b;case '%':return a%b;
      case '**':case '^':return a**b;case '<':return a<b;case '>':return a>b;case '<=':return a<=b;case '>=':return a>=b;
      case '==':case '===':return a===b;case '!=':case '!==':return a!==b;
      default:throw new Error('Unsupported operator.');
    }
  }
  return run(tree,context);
}

export function compileFunctions(source='') {
  const functions=new Map();
  for(const [index,line] of source.split(/\r?\n/).entries()){
    const text=line.replace(/#.*$/,'').trim();if(!text)continue;
    const match=/^([A-Za-z_][\w]*)\s*\(([^)]*)\)\s*=\s*(.+)$/.exec(text);
    if(!match)throw new Error(`Function line ${index+1}: use name(argument) = expression.`);
    const [,name,raw,body]=match,args=raw.trim()?raw.split(',').map(x=>x.trim()):[];
    if(RESERVED.has(name)||Object.hasOwn(BUILTINS,name)||name==='noise'||functions.has(name))throw new Error(`Function '${name}' is reserved or duplicated.`);
    if(args.length>8||new Set(args).size!==args.length||args.some(x=>! /^[A-Za-z_]\w*$/.test(x)||RESERVED.has(x)))throw new Error(`Invalid arguments for '${name}'.`);
    functions.set(name,{args,tree:parseExpression(body)});
    if(functions.size>24)throw new Error('Use up to 24 named functions.');
  }
  return functions;
}

export function compileFormula(source='1',functions=new Map()) {
  const tree=parseExpression(source);
  return context=>evaluateExpression(tree,context,functions);
}
