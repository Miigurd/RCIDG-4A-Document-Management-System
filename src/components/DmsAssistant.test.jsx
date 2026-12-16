import { fireEvent, render, screen } from '@testing-library/react';
import DmsAssistant from './DmsAssistant';

const user = {role: 'SECTION', section: '["INVES","ADM"]'};
const reply = data => ({ok:true, json:async()=>data});
const originalFetch = global.fetch;
beforeEach(() => { global.fetch = jest.fn(); });
afterEach(() => { global.fetch = originalFetch; });

function open() {
  render(<DmsAssistant authToken="session" user={user}/>);
  fireEvent.click(screen.getByText('DMS Assistant'));
  expect(screen.getByText(/INVES, ADM/)).toBeInTheDocument();
}
function ask(text) {
  fireEvent.change(screen.getByLabelText('Ask DMS'), {target:{value:text}});
  fireEvent.click(screen.getByRole('button',{name:'Ask'}));
}

test('authenticated follow-ups pass only the prompt and opaque turn, and record previews recheck access',async()=>{
  global.fetch.mockResolvedValueOnce(reply({turn:'turn',message:'Which year?'}))
    .mockResolvedValueOnce(reply({message:'1 matching record.', total:1,
      references:[{id:12,control:'MC-123',section:'ADM',status:'Pending'}]}))
    .mockResolvedValueOnce(reply({subjectText:'Meeting',sectionCtrlNo:'ADM-123',section:'ADM',status:'Pending',dateReceived:'2026-12-01'}));
  open();
  ask('List records in December');
  expect(await screen.findByText('Which year?')).toBeInTheDocument();
  ask('2026');
  expect(await screen.findByText('1 matching record.')).toBeInTheDocument();
  expect(global.fetch).toHaveBeenNthCalledWith(2,'/assistant/ask',expect.objectContaining({
    headers:expect.objectContaining({Authorization:'Bearer session'}),
    body:JSON.stringify({question:'2026',turn:'turn'}),
  }));
  fireEvent.click(screen.getByText('MC-123'));
  expect(await screen.findByText('Meeting')).toBeInTheDocument();
  expect(global.fetch).toHaveBeenLastCalledWith('/records/12', expect.objectContaining({
    headers:expect.objectContaining({Authorization:'Bearer session'}),
  }));
  fireEvent.click(screen.getByText('Clear'));
  expect(screen.queryByText('Meeting')).toBeNull();
});

test('cancels an in-flight request on clear and supports escape',()=>{
  global.fetch.mockReturnValue(new Promise(()=>{}));
  open();
  fireEvent.click(screen.getByText('List pending records'));
  const signal=global.fetch.mock.calls[0][1].signal;
  fireEvent.click(screen.getByText('Clear'));
  expect(signal.aborted).toBe(true);
  fireEvent.keyDown(screen.getByLabelText('Ask DMS'),{key:'Escape'});
  expect(screen.queryByRole('dialog')).toBeNull();
});
