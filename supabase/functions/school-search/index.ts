Deno.serve(async (req) => {
  const headers = {'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'content-type','Access-Control-Allow-Methods':'GET, OPTIONS','Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'};
  const reply = (data, status = 200) => new Response(JSON.stringify(data), {status, headers});
  if (req.method === 'OPTIONS') return new Response(null, {headers});
  if (req.method !== 'GET') return reply({}, 405);
  const params = new URL(req.url).searchParams;
  if (params.get('rankings') === 'true') {
    const year = params.get('year') ?? '2026';
    if (!['2020','2021','2022','2023','2024','2025','2026'].includes(year)) return reply({error:'暂无该年度数据'}, 400);
    try {
      const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
      if (!key) return reply({error:'查询暂不可用'}, 503);
      const historical = year !== '2026';
      const counts = new Map();
      for (let offset=0; ; offset+=1000) {
        const url = new URL(Deno.env.get('SUPABASE_URL') + '/rest/v1/' + (historical ? 'cupet_historical_awards' : 'cupet_awards'));
        url.searchParams.set('select',historical?'merged_school,award_level':'merged_school,award_level,excluded_from_statistics:official_report->excluded_from_statistics');
        if (historical) url.searchParams.set('competition_year','eq.'+year);
        if (!historical && params.get('scope') === 'regular') url.searchParams.set('category','neq.国际赛道');
        url.searchParams.set('order',historical?'source_row.asc':'category.asc,id.asc');
        url.searchParams.set('limit','1000');
        url.searchParams.set('offset',String(offset));
        const response=await fetch(url,{headers:{apikey:key,Authorization:'Bearer '+key}});
        if (!response.ok) return reply({error:'查询暂不可用'},503);
        const data=await response.json();
        for (const item of data) {
          if (item.excluded_from_statistics === true) continue;
          const name=typeof item.merged_school==='string'?item.merged_school.trim():'';
          if (!name) continue;
          if (!counts.has(name)) counts.set(name,{school:name,first:0,second:0,third:0,excellent:0});
          const field={'一等奖':'first','二等奖':'second','三等奖':'third','优秀奖':'excellent'}[item.award_level];
          if(field) counts.get(name)[field]++;
        }
        if(data.length<1000)break;
      }
      return reply({year,schools:Array.from(counts.values())});
    } catch { return reply({error:'查询暂不可用'},503); }
  }
  if (params.get('recent_schools') === 'true') {
    try {
      const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
      if (!key) return reply({error:'查询暂不可用'}, 503);
      const schools = [];
      const seen = new Set();
      for (let offset = 0; ; offset += 200) {
        const url = new URL(Deno.env.get('SUPABASE_URL') + '/rest/v1/cupet_awards');
        url.searchParams.set('select','merged_school,published_date:official_report->>published_date,source_url:official_report->>source_url,source_type:official_report->>source_type,source_publisher:official_report->>source_publisher,excluded_from_statistics:official_report->excluded_from_statistics');
        url.searchParams.set('official_report->>published_date','not.is.null');
        url.searchParams.set('order','official_report->>published_date.desc,merged_school.asc,official_report->>source_url.asc');
        url.searchParams.set('limit','200');
        url.searchParams.set('offset',String(offset));
        const resp = await fetch(url, {headers:{apikey:key,Authorization:'Bearer '+key}});
        if (!resp.ok) return reply({error:'查询暂不可用'},503);
        const rows = await resp.json();
        for (const row of rows) {
          if (row.excluded_from_statistics === true) continue;
          const school = typeof row.merged_school === 'string' ? row.merged_school.trim() : '';
          const date = row.published_date;
          const source = row.source_url;
          if (!school || seen.has(school) || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
          const parsedDate = new Date(date + 'T00:00:00Z');
          if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0,10) !== date) continue;
          const publisher = typeof row.source_publisher === 'string' ? row.source_publisher.trim() : '';
          let reportUrl = null;
          try {
            if (typeof source === 'string' && new URL(source).protocol === 'https:') reportUrl = source;
          } catch {}
          if (!reportUrl && (row.source_type !== 'official_wechat_capture' || !publisher)) continue;
          seen.add(school);
          schools.push({school, published_date:date, source_url:reportUrl, source_publisher:publisher || null});
          if (schools.length === 5 && params.get('all') !== 'true') return reply({schools});
        }
        if (rows.length < 200) return reply({schools});
      }
    } catch { return reply({error:'查询暂不可用'},503); }
  }
  const q = (params.get('school') ?? '').trim().replace(/\(/g,'（').replace(/\)/g,'）');
  if (q.length < 3 || q.length > 60 || /[,%*]/.test(q)) return reply({error:'请输入完整高校名称'}, 400);
  const year = params.get('year') ?? '2026';
  if (!['2020','2021','2022','2023','2024','2025','2026'].includes(year)) return reply({error:'暂无该年度数据'}, 400);
  try {
    const historical = year !== '2026';
    const table = historical ? 'cupet_historical_awards' : 'cupet_awards';
    const url = new URL(Deno.env.get('SUPABASE_URL') + '/rest/v1/' + table);
    url.searchParams.set('merged_school','eq.' + q);
    if (historical) {
      url.searchParams.set('competition_year','eq.' + year);
      url.searchParams.set('select','school,category,topic,award_level,students,teachers');
      url.searchParams.set('order','source_row.asc');
    } else {
      url.searchParams.set('select','category,id,school,merged_school,topic,status,page,campus_status,award_level,record_origin,official_report');
      // New clients explicitly opt into all four award levels.
      // Older detail cards support only first/second prizes.
      if (params.get('include_all_awards') !== 'true') {
        url.searchParams.set('award_level', params.get('include_second') === 'true'
          ? 'in.(一等奖,二等奖)' : 'eq.一等奖');
      }
      url.searchParams.set('order','award_level.asc,category.asc,id.asc');
    }
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!key) return reply({},500);
    const dbHeaders = {apikey:key,Authorization:'Bearer '+key};
    const fetchAll = async () => {
      const result = [];
      for (let offset=0; ; offset+=1000) {
        url.searchParams.set('limit','1000');
        url.searchParams.set('offset',String(offset));
        const response = await fetch(url, {headers:dbHeaders});
        if (!response.ok) throw Error('Query unavailable');
        const data = await response.json();
        if (!Array.isArray(data)) throw Error('Invalid result');
        result.push(...data.filter(row => historical || row.official_report?.excluded_from_statistics !== true));
        if (data.length < 1000) return result;
      }
    };
    let rows = await fetchAll();
    if (!rows.length) {
      // An exact campus name can also be queried on its own.
      url.searchParams.delete('merged_school');
      url.searchParams.set('school','eq.' + q);
      rows = await fetchAll();
    }
    if (historical) { const mask = n => { if (typeof n !== 'string') return ''; const cs = Array.from(n.trim().replace(/\s+/gu, '')); return cs.length <= 1 ? '*' : cs[0] + '*'.repeat(cs.length - 1); }; return reply(rows.map(r => ({...r, students:(r.students || []).map(mask), teachers:(r.teachers || []).map(mask)}))); }
    const maskName = name => {
      if (typeof name !== 'string') return '';
      const chars = Array.from(name.trim().replace(/\s+/gu, ''));
      if (!chars.length) return '';
      if (chars.length === 1) return '*';
      return chars[0] + '*'.repeat(chars.length - 1);
    };
    return reply(rows.map(({official_report: report, ...row}) => {
      const names = [
        ...(Array.isArray(report?.students) ? report.students.map(n => [typeof n === 'string' ? n.trim() : n, maskName(n)]) : []),
        ...(Array.isArray(report?.teachers) ? report.teachers.map(n => [typeof n === 'string' ? n.trim() : n, maskName(n)]) : [])
      ].filter(([n]) => typeof n === 'string' && n.length > 0).sort((a,b) => b[0].length - a[0].length);
      const scrub = value => {
        if (typeof value === 'string') return names.reduce((s,[name,label]) => s.split(name).join(label),value);
        if (Array.isArray(value)) return value.map(scrub);
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [k,scrub(v)]));
        return value;
      };
      const result = {
      ...row,
      official_report: report ? {
        source_url:report.source_url, published_date:report.published_date,
        source_type:report.source_type, source_publisher:report.source_publisher, source_title:report.source_title,
        source_filename:report.source_filename || report.provisional_list_source?.filename,
        source_page:report.source_page ?? report.provisional_list_source?.page,
        source_row_number:report.source_row_number ?? report.provisional_list_source?.row_number,
        students:Array.isArray(report.students) ? report.students.map(maskName) : null,
        teachers:Array.isArray(report.teachers) ? report.teachers.map(maskName) : null,
        students_complete:report.students_complete,
        teachers_complete:report.teachers_complete,
        track:report.track, uncertainties:report.uncertainties || [],
        track_assessment:report.track_assessment ? {
          method:report.track_assessment.method, basis:report.track_assessment.basis,
          source_filename:report.track_assessment.source_filename, source_page:report.track_assessment.source_page
        } : null
      } : null
    };
      const sourceUrl = result.official_report?.source_url;
      if (result.official_report) delete result.official_report.source_url;
      const safe = scrub(result);
      if (safe.official_report) {
        let decoded = sourceUrl;
        try { decoded = decodeURIComponent(sourceUrl || ''); } catch { decoded = ''; }
        safe.official_report.source_url = names.some(([name]) => decoded.includes(name)) ? null : sourceUrl;
      }
      return safe;
    }));
  } catch { return reply({error:'查询暂不可用'},503); }
});


