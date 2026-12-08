const dayMilliseconds = 86400000;
const pieColors = ['#357ec2','#43a89d','#697fca','#d59a51','#789abb','#8a789a','#c06e79','#70a36a'];
let chartSerial = 0;

export const datePresets = [
  ['7d','近 7 天'],['15d','近 15 天'],['1m','近 1 个月'],['3m','近 3 个月'],
  ['6m','近 6 个月'],['12m','近 1 年'],['custom','自定义'],
];

const isoDay = date => date.toISOString().slice(0,10);
const plusDays = (date,days) => new Date(+date + days*dayMilliseconds);
const plusMonths = (date,months) => {
  const target = new Date(+date);
  const day = target.getUTCDate();
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth()+months);
  const next = new Date(+target);
  next.setUTCMonth(next.getUTCMonth()+1,0);
  target.setUTCDate(Math.min(day,next.getUTCDate()));
  return target;
};

export function activityDates(preset,now=Date.now()) {
  const to = isoDay(new Date(now+8*3600000));
  const end = new Date(to);
  const amount = Number.parseInt(preset,10);
  const start = preset.endsWith('d') ? plusDays(end,1-amount) : plusDays(plusMonths(end,-amount),1);
  return {from:isoDay(start),to};
}

export function trendBuckets(byDay,{from,to},granularity='auto') {
  const first = new Date(from);
  const end = new Date(to);
  const days = (+end - +first)/dayMilliseconds + 1;
  const mode = granularity === 'auto' ? (days <= 31 ? 'day' : days <= 120 ? 'week' : 'month') : granularity;
  const monthSpan = (end.getUTCFullYear()-first.getUTCFullYear())*12 + end.getUTCMonth()-first.getUTCMonth()+1;
  const monthStride = Math.max(1,Math.ceil(monthSpan/120));
  const counts = new Map(byDay.map(({date,count}) => [date,count]));
  const buckets = [];
  for (let cursor=first; cursor<=end;) {
    const start = isoDay(cursor);
    const monthStart = new Date(+cursor);
    monthStart.setUTCDate(1);
    const next = mode === 'month' ? plusMonths(monthStart,monthStride)
      : plusDays(cursor,mode === 'week' ? 7 : 1);
    const last = next > end ? to : isoDay(plusDays(next,-1));
    const count = mode === 'day' ? counts.get(start) || 0 : byDay.reduce((total,row) =>
      total + (row.date >= start && row.date <= last ? row.count : 0),0);
    buckets.push({start,last,count});
    cursor = next;
  }
  return {buckets,unit:mode === 'day' ? '按天' : mode === 'week' ? '每 7 天' : monthStride === 1 ? '按月' : '每 '+monthStride+' 个月'};
}

function node(tag,className,text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function svgNode(tag,attributes,text) {
  const element = document.createElementNS('http://www.w3.org/2000/svg',tag);
  for (const [name,value] of Object.entries(attributes)) element.setAttribute(name,value);
  if (text !== undefined) element.textContent = text;
  return element;
}

export function trendChart(data,range) {
  if (!data.some(item => item.count)) return node('p','activity-chart-empty','该时段暂无问答记录。');
  const root = node('div','activity-trend');
  const controls = node('div','activity-trend-controls');
  const units = node('div','activity-trend-units');
  units.setAttribute('role','group');
  units.setAttribute('aria-label','趋势汇总周期');
  const plot = node('div','activity-trend-plot');
  const dataRange = {from:data[0].date,to:data.at(-1).date};
  const duration = ({from,to}) => (Date.parse(to)-Date.parse(from))/dayMilliseconds+1;
  const canFocus = duration(range)>60 && duration(dataRange)<duration(range)/2;
  let focused = canFocus;
  let mode = 'auto';
  const focusButton = node('button','activity-chart-choice');
  focusButton.type = 'button';
  focusButton.addEventListener('click',() => {focused = !focused; render();});
  if (canFocus) controls.append(focusButton);
  controls.append(units);
  root.append(controls,plot);
  const options = [['auto','自动'],['day','日'],['week','周'],['month','月']].map(([id,label]) => {
    const control = node('button','activity-chart-choice',label);
    control.type = 'button';
    control.addEventListener('click',() => { mode = id; render(); });
    units.append(control);
    return [id,control];
  });
  function render() {
    const windowRange = focused ? dataRange : range;
    const days = duration(windowRange);
    for (const [id,control] of options) {
      control.disabled = (id==='day' && days>366) || (id==='week' && days>840);
      if (control.disabled && mode===id) mode = 'auto';
      control.title = control.disabled ? '缩短时间范围后可用' : '';
    }
    for (const [id,control] of options) control.setAttribute('aria-pressed',String(id===mode));
    focusButton.textContent = focused ? '有记录区间' : '完整区间';
    focusButton.setAttribute('aria-label','切换趋势图日期区间');
    focusButton.setAttribute('aria-pressed',String(focused));
    const {buckets,unit} = trendBuckets(data,windowRange,mode);
    plot.replaceChildren(...trendPlot(buckets,unit));
  }
  render();
  return root;
}

function trendPlot(buckets,unit) {
  const readout = node('p','activity-chart-tip',unit + '汇总 · 单位：次');
  const svg = svgNode('svg',{viewBox:'0 0 600 192',class:'activity-line','aria-label':'问答量折线图'});
  const chartId = ++chartSerial;
  const left = 48, right = 575, top = 14, bottom = 153;
  const peak = Math.max(...buckets.map(item => item.count));
  const scale = 10**Math.floor(Math.log10(Math.max(1,peak/4)));
  const step = [1,2,2.5,5,10].map(value=>value*scale).find(value=>value>=Math.max(1,peak/4) && Number.isInteger(value));
  const ticks = Math.max(1,Math.ceil(peak/step));
  const x = index => buckets.length === 1 ? (left+right)/2 : left + index*(right-left)/(buckets.length-1);
  const y = count => bottom - count*(bottom-top)/(step*ticks);
  for (let tick=0;tick<=ticks;tick++) {
    const position = y(tick*step);
    svg.append(svgNode('line',{x1:left,x2:right,y1:position,y2:position,class:'activity-grid-line'}),
      svgNode('text',{x:left-12,y:position+4,'text-anchor':'end'},String(tick*step)));
  }
  const gradientId = 'activity-trend-fill-' + chartId;
  const gradient = svgNode('linearGradient',{id:gradientId,x1:0,y1:0,x2:0,y2:1});
  gradient.append(svgNode('stop',{offset:'0%','stop-color':'#73b6ed','stop-opacity':'.32'}),
    svgNode('stop',{offset:'100%','stop-color':'#73b6ed','stop-opacity':'.04'}));
  const defs = svgNode('defs',{});
  defs.append(gradient);
  svg.append(defs);
  const points = buckets.map((item,index) => x(index)+','+y(item.count)).join(' ');
  if (buckets.length > 1) svg.append(svgNode('polygon',{
    points:x(0)+','+bottom+' '+points+' '+x(buckets.length-1)+','+bottom,fill:'url(#'+gradientId+')',class:'activity-trend-area',
  }),svgNode('polyline',{points,class:'activity-line-path',pathLength:1}));
  const guide = svgNode('line',{y1:top,y2:bottom,class:'activity-trend-guide',visibility:'hidden'});
  svg.append(guide);
  const shownLabels = Math.min(5,buckets.length);
  const labels = new Set(Array.from({length:shownLabels},(_,index) => Math.round(index*(buckets.length-1)/Math.max(1,shownLabels-1))));
  const markers = [];
  let active = -1;
  let pinned = -1;
  const labelFor = item => item.start + (item.last === item.start ? '' : ' 至 ' + item.last) + ' · ' + item.count + ' 次';
  function show(index) {
    if (active === index) return;
    markers[active]?.classList.remove('is-active');
    active = index;
    guide.setAttribute('visibility',index < 0 ? 'hidden' : 'visible');
    readout.textContent = index < 0 ? unit + '汇总 · 单位：次' : labelFor(buckets[index]);
    if (index >= 0) {
      guide.setAttribute('x1',x(index));
      guide.setAttribute('x2',x(index));
      markers[index].classList.add('is-active');
    }
  }
  buckets.forEach((item,index) => {
    const point = svgNode('circle',{cx:x(index),cy:y(item.count),r:4,
      class:'activity-point'+(buckets.length===1?' is-single':'')+(item.count===peak?' is-peak':''),tabindex:0,'aria-label':labelFor(item)});
    point.addEventListener('focus',()=>show(index));
    point.addEventListener('blur',()=>show(pinned));
    markers.push(point);
    svg.append(point);
    if (labels.has(index)) svg.append(svgNode('text',{x:x(index),y:178,'text-anchor':'middle'},
      unit.includes('月') ? item.start.slice(0,7) : item.start.slice(5).replace('-','/')));
  });
  function pointIndex(event) {
    const coordinate = new DOMPoint(event.clientX,event.clientY).matrixTransform(svg.getScreenCTM().inverse());
    if (coordinate.x<left-12 || coordinate.x>right+12 || coordinate.y<top-7 || coordinate.y>bottom+7) return -1;
    return Math.round(Math.max(0,Math.min(1,(coordinate.x-left)/(right-left)))*(buckets.length-1));
  }
  svg.addEventListener('pointermove',event => {
    const index = pointIndex(event);
    show(index < 0 ? pinned : index);
  });
  svg.addEventListener('pointerleave',()=>show(pinned));
  svg.addEventListener('click',event => {
    const index = pointIndex(event);
    if (index >= 0) { pinned = index; show(index); }
  });
  return [svg,readout];
}

export function distributionChart(items) {
  const total = items.reduce((sum,item) => sum+item.count,0);
  if (!total) return node('p','activity-chart-empty','该时段暂无问题分布。');
  const root = node('div','activity-distribution');
  const pie = node('div','activity-pie');
  pie.setAttribute('role','img');
  pie.setAttribute('aria-label','问题分布，共 '+total+' 次');
  const pieCenter = node('span','activity-pie-center');
  pieCenter.append(node('strong','',String(total)),node('small','','次问答'));
  const legend = node('ul','activity-legend');
  let offset = 0;
  const segments = [];
  items.forEach(({name,count},index) => {
    const color = pieColors[index % pieColors.length];
    const percent = count/total*100;
    if (count) {
      segments.push(color+' '+offset+'% '+(offset+percent)+'%');
      offset += percent;
    }
    const item = node('li','activity-legend-row');
    item.tabIndex = 0;
    item.style.setProperty('--activity-color',color);
    item.style.setProperty('--activity-share',percent+'%');
    item.setAttribute('aria-label',name+'，'+count+' 次，占 '+new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(percent)+'%');
    const dot = node('span','activity-legend-dot');
    dot.style.background = color;
    item.append(dot,node('span','activity-legend-name',name),
      node('strong','',String(count)),node('span','activity-percent',new Intl.NumberFormat('zh-CN',{maximumFractionDigits:1}).format(percent)+'%'));
    legend.append(item);
  });
  pie.style.background = 'conic-gradient('+segments.join(',')+')';
  pie.append(pieCenter);
  root.append(pie,legend);
  return root;
}
