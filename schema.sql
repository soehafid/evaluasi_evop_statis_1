-- Jalankan seluruh isi file ini di Supabase > SQL Editor
create table profiles(
  id uuid primary key references auth.users on delete cascade,
  nama text, nim text,
  role text not null default 'peserta' check (role in ('admin','peserta')),
  created_at timestamptz default now());

create table questions(
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('pg','bs','esai')),
  text text not null, options jsonb, answer text,
  points numeric not null default 1, created_at timestamptz default now());

create table exams(
  id uuid primary key default gen_random_uuid(),
  title text not null, duration_min int not null default 30,
  start_at timestamptz, end_at timestamptz,
  active boolean not null default false, n_questions int not null default 0,
  show_result boolean not null default false, created_at timestamptz default now());

create table exam_questions(
  exam_id uuid references exams on delete cascade,
  question_id uuid references questions on delete cascade,
  primary key(exam_id,question_id));

create table exam_assign(
  exam_id uuid references exams on delete cascade,
  user_id uuid references profiles on delete cascade,
  primary key(exam_id,user_id));

create table attempts(
  id uuid primary key default gen_random_uuid(),
  exam_id uuid not null references exams on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  started_at timestamptz not null default now(),
  deadline timestamptz not null, submitted_at timestamptz,
  status text not null default 'berjalan' check (status in ('berjalan','selesai','waktu_habis')),
  q_order jsonb not null, score_auto numeric not null default 0,
  score_essay numeric not null default 0, violations int not null default 0,
  unique(exam_id,user_id));

create table answers(
  attempt_id uuid references attempts on delete cascade,
  question_id uuid references questions on delete cascade,
  answer text, score numeric, saved_at timestamptz default now(),
  primary key(attempt_id,question_id));

create table logs(
  id bigserial primary key,
  attempt_id uuid references attempts on delete cascade,
  user_id uuid, event text, at timestamptz default now());

-- Profil otomatis (selalu 'peserta'; admin ditetapkan manual lewat SQL)
create function handle_new_user() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into profiles(id,nama,nim) values(new.id,
    coalesce(new.raw_user_meta_data->>'nama',''),
    coalesce(new.raw_user_meta_data->>'nim',split_part(new.email,'@',1)));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

create function is_admin() returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from profiles where id=auth.uid() and role='admin') $$;

-- Penilaian otomatis (pg & bs). Tidak dapat dipanggil langsung dari browser.
create function grade_attempt(p_attempt uuid) returns void language plpgsql security definer set search_path=public as $$
begin
  update answers a set score = case when lower(trim(a.answer))=lower(trim(q.answer)) then q.points else 0 end
    from questions q where q.id=a.question_id and a.attempt_id=p_attempt and q.type in('pg','bs');
  update attempts t set
    score_auto=coalesce((select sum(a.score) from answers a join questions q on q.id=a.question_id where a.attempt_id=t.id and q.type in('pg','bs')),0),
    score_essay=coalesce((select sum(a.score) from answers a join questions q on q.id=a.question_id where a.attempt_id=t.id and q.type='esai'),0)
  where t.id=p_attempt;
end $$;
revoke execute on function grade_attempt(uuid) from public, anon, authenticated;

-- Kumpulkan otomatis semua ujian yang waktunya habis (peserta menutup browser, dll)
create function finalize_expired() returns void language plpgsql security definer set search_path=public as $$
declare r record;
begin
  for r in select id from attempts where status='berjalan' and deadline < now()-interval '15 seconds'
           and (user_id=auth.uid() or is_admin()) loop
    update attempts set status='waktu_habis', submitted_at=deadline where id=r.id;
    perform grade_attempt(r.id);
  end loop;
end $$;

create function my_exams() returns table(id uuid,title text,duration_min int,start_at timestamptz,end_at timestamptz,status text,score numeric)
language plpgsql security definer set search_path=public as $$
begin
  perform finalize_expired();
  return query select e.id,e.title,e.duration_min,e.start_at,e.end_at,t.status,
    case when e.show_result and t.status is not null and t.status<>'berjalan' then t.score_auto+t.score_essay end
  from exams e join exam_assign s on s.exam_id=e.id and s.user_id=auth.uid()
  left join attempts t on t.exam_id=e.id and t.user_id=auth.uid()
  where e.active order by e.start_at nulls last;
end $$;

create function start_attempt(p_exam uuid) returns json language plpgsql security definer set search_path=public as $$
declare e exams; t attempts; ids uuid[];
begin
  perform finalize_expired();
  select * into e from exams where id=p_exam and active;
  if not found then raise exception 'Ujian tidak aktif'; end if;
  if not exists(select 1 from exam_assign where exam_id=p_exam and user_id=auth.uid()) then
    raise exception 'Anda tidak terdaftar pada ujian ini'; end if;
  select * into t from attempts where exam_id=p_exam and user_id=auth.uid();
  if not found then
    if e.start_at is not null and now()<e.start_at then raise exception 'Ujian belum dimulai'; end if;
    if e.end_at is not null and now()>e.end_at then raise exception 'Ujian sudah ditutup'; end if;
    select array_agg(question_id order by random()) into ids from exam_questions where exam_id=p_exam;
    if ids is null then raise exception 'Belum ada soal'; end if;
    if e.n_questions>0 and e.n_questions<array_length(ids,1) then ids:=ids[1:e.n_questions]; end if;
    insert into attempts(exam_id,user_id,deadline,q_order)
      values(p_exam,auth.uid(),now()+make_interval(mins=>e.duration_min),to_jsonb(ids)) returning * into t;
  end if;
  return json_build_object('attempt_id',t.id,'status',t.status,'deadline',t.deadline,'now',now());
end $$;

-- Soal TANPA kunci jawaban, sesuai urutan acak peserta
create function get_attempt_questions(p_attempt uuid) returns json language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from attempts where id=p_attempt and user_id=auth.uid()) then raise exception 'Akses ditolak'; end if;
  return json_build_object(
    'questions',(select json_agg(json_build_object('id',q.id,'type',q.type,'text',q.text,'options',q.options,'points',q.points) order by o.ord)
       from attempts t, jsonb_array_elements_text(t.q_order) with ordinality o(qid,ord)
       join questions q on q.id=o.qid::uuid where t.id=p_attempt),
    'answers',(select coalesce(json_object_agg(question_id,answer),'{}'::json) from answers where attempt_id=p_attempt));
end $$;

create function save_answer(p_attempt uuid,p_question uuid,p_answer text) returns void language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from attempts where id=p_attempt and user_id=auth.uid() and status='berjalan' and now()<=deadline+interval '10 seconds') then
    raise exception 'Waktu habis atau akses ditolak'; end if;
  if not exists(select 1 from attempts where id=p_attempt and q_order ? p_question::text) then raise exception 'Soal tidak valid'; end if;
  insert into answers(attempt_id,question_id,answer) values(p_attempt,p_question,p_answer)
  on conflict(attempt_id,question_id) do update set answer=excluded.answer, saved_at=now();
end $$;

create function submit_attempt(p_attempt uuid) returns json language plpgsql security definer set search_path=public as $$
declare s text;
begin
  update attempts set status=case when now()>deadline then 'waktu_habis' else 'selesai' end, submitted_at=now()
    where id=p_attempt and user_id=auth.uid() and status='berjalan';
  perform grade_attempt(p_attempt);
  select status into s from attempts where id=p_attempt and user_id=auth.uid();
  return json_build_object('status',s);
end $$;

create function log_event(p_attempt uuid,p_event text) returns void language plpgsql security definer set search_path=public as $$
begin
  if not exists(select 1 from attempts where id=p_attempt and user_id=auth.uid() and status='berjalan') then return; end if;
  insert into logs(attempt_id,user_id,event) values(p_attempt,auth.uid(),left(p_event,100));
  update attempts set violations=violations+1 where id=p_attempt;
end $$;

create function admin_recalc(p_attempt uuid) returns void language plpgsql security definer set search_path=public as $$
begin
  if not is_admin() then raise exception 'Hanya admin'; end if;
  perform grade_attempt(p_attempt);
end $$;

-- Row Level Security: peserta TIDAK bisa membaca tabel soal/kunci/hasil secara langsung
alter table profiles enable row level security;
alter table questions enable row level security;
alter table exams enable row level security;
alter table exam_questions enable row level security;
alter table exam_assign enable row level security;
alter table attempts enable row level security;
alter table answers enable row level security;
alter table logs enable row level security;

create policy "self read" on profiles for select using (id=auth.uid());
create policy "admin all" on profiles for all using (is_admin()) with check (is_admin());
create policy "admin all" on questions for all using (is_admin()) with check (is_admin());
create policy "admin all" on exams for all using (is_admin()) with check (is_admin());
create policy "admin all" on exam_questions for all using (is_admin()) with check (is_admin());
create policy "admin all" on exam_assign for all using (is_admin()) with check (is_admin());
create policy "admin all" on attempts for all using (is_admin()) with check (is_admin());
create policy "admin all" on answers for all using (is_admin()) with check (is_admin());
create policy "admin all" on logs for all using (is_admin()) with check (is_admin());

-- SETELAH mendaftar lewat aplikasi, jadikan akun Anda admin (ganti NIM):
-- update profiles set role='admin' where nim='NIM_ANDA';
