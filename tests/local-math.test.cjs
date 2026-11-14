const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('fs'), path=require('path'), ts=require('typescript'), katex=require('katex');
function load(file){const m={exports:{}};const js=ts.transpileModule(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;new Function('require','module','exports',js)(id=>id==='./math-display'?load('lib/math-display.ts'):require(id),m,m.exports);return m.exports;}
const {formatLocalMath,hasMathContext}=load('lib/local-math.ts');
function format(text,question='I would like to learn about fractions.'){
 return formatLocalMath(text,[{role:'user',text:question},{role:'agent',text}]);
}
function formulas(text){return format(text).expressions.map(x=>x.latex);}
test('the reported chocolate example displays both ways of saying 1/4',()=>{
 const text='Sure! Imagine you have a chocolate bar with four equal pieces. If you eat one piece, you have eaten one fourth of the bar. We write that as one over four. Does that help?';
 assert.equal(formulas(text).filter(x=>x==='\\frac{1}{4}').length,2);
});
test('the reported multiplication, addition and concluding fractions render',()=>{
 for(const [text,expected] of [
  ['So, what does three times two give us?','3 \\times 2'],
  ['So now our first fraction becomes six over eight. Now we can just add the top numbers. What is six plus seven?','\\frac{6}{8}'],
  ['What is six plus seven?','6 + 7'],
  ['Perfect! So we have thirteen on top and eight at the bottom. That gives us thirteen over eight.','\\frac{13}{8}'],
 ]) assert.ok(formulas(text).includes(expected),JSON.stringify(formulas(text)));
});
test('formats entire stated equation without evaluating or inventing an answer',()=>{
 assert.ok(formulas('Three quarters plus one half equals five quarters.').includes('\\frac{3}{4} + \\frac{1}{2} = \\frac{5}{4}'));
 assert.deepEqual(formulas('Three times two'),['3 \\times 2']);
});
test('non-math numbers and topic switches remain untouched',()=>{
 for(const [question,text] of [
  ['What happened in 1947?','India gained independence in nineteen forty seven.'],
  ['Tell me a story.','There were four children.'],
  ['What time does school start?','School starts at eight.'],
  ['Explain photosynthesis.','Plants use two types of chlorophyll.'],
 ]){
  assert.equal(format(text,question).isMath,false);
  const turns=[{role:'user',text:'Teach fractions.'},{role:'agent',text:'We can add fractions.'},{role:'user',text:question},{role:'agent',text}];
  assert.equal(formatLocalMath(text,turns).isMath,false);
 }
});
test('math follow-ups keep context and class clarification alone invents no fractions',()=>{
 const turns=[{role:'user',text:'What is 3/4 plus 7/8?'},{role:'agent',text:'Find the common denominator.'},{role:'user',text:'Eight.'},{role:'agent',text:'Eight is perfect.'},{role:'user',text:'Two.'}];
 assert.equal(hasMathContext(turns),true);
 assert.equal(formatLocalMath('Multiply three times two.',turns).expressions[0].latex,'3 \\times 2');
 assert.equal(format('Could you tell me which class you are in?').expressions.length,0);
});
test('preserves exact original spans and parses fractions, roots, powers, mixed and large numbers',()=>{
 for(const text of ['one and one half','square root of nine','x squared','two to the power of three','twenty-one over thirty-two','one hundred and twenty five over two','3/4 plus 7/8']){
  const result=format(text);
  assert.ok(result.expressions.length,text);
  for(const item of result.expressions){assert.ok(text.includes(item.source));assert.doesNotThrow(()=>katex.renderToString(item.latex,{trust:false,strict:'error',maxExpand:200,maxSize:10}));}
 }
 assert.deepEqual(formulas('one and one half'),['1\\frac{1}{2}']);
});
test('actual TutorReply renders MathML without any network request',()=>{
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
 const filename=path.join(__dirname,'../app/components/tutor-reply.tsx');
 const js=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
 const m={exports:{}};
 new Function('require','module','exports',js)(id=>id==='@/lib/local-math'?{formatLocalMath}:require(id),m,m.exports);
 const text='We write that as one over four.';
 const turns=[{role:'user',text:'Teach me fractions.'},{role:'agent',text}];
 const html=renderToStaticMarkup(React.createElement(m.exports.TutorReply,{text,turns}));
 assert.match(html,/<mfrac>/);assert.match(html,/Original spoken answer/);assert.match(html,/one over four/);
 const ordinary=renderToStaticMarkup(React.createElement(m.exports.TutorReply,{text:'There were four children.',turns:[{role:'user',text:'Tell me a story.'}]}));
 assert.doesNotMatch(ordinary,/<math/);
 assert.doesNotMatch(fs.readFileSync(filename,'utf8'),/fetch\(/);
});