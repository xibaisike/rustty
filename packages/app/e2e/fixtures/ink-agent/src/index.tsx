import React, { useState, useEffect } from 'react';
import { render, Static, Text, Box, useInput } from 'ink';

const spinnerFrames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
const LOADING_TICK_MS = 80;
const LOADING_DURATION_MS = 2000;

interface ConversationItem {
  id: string;
  text: string;
}

const staticLines: ConversationItem[] = [
  {
    id: 'ghost',
    text: '用户惊恐地发现，明明刚才已经滚动过去、看不见的昨天的一段代码，突然出现在屏幕中间，和今天的对话混在一起',
  },
  {
    id: 'welcome',
    text: 'hello world! \n'.repeat(50),
  },
];

function App() {
  const [frame, setFrame] = useState(0);
  const [loading, setLoading] = useState(true);
  const [epoch, setEpoch] = useState(0);

  useInput((input, key) => {
    if (input === 'q' || (key.ctrl && input === 'c')) {
      process.exit(0);
    }
  });

  useEffect(() => {
    const tick = setInterval(() => setFrame(f => f + 1), LOADING_TICK_MS);
    const done = setTimeout(() => {
      clearInterval(tick);
      setLoading(false);
    }, LOADING_DURATION_MS);
    return () => {
      clearInterval(tick);
      clearTimeout(done);
    };
  }, []);

  useEffect(() => {
    const onResize = () => setEpoch(e => e + 1);

    process.stdout.on('resize', onResize);
    return () => {
      process.stdout.off('resize', onResize);
    };
  }, []);

  if (loading) {
    return (
      <Box flexDirection="column">
        <Text color="cyan">
          {spinnerFrames[frame % spinnerFrames.length]} Loading {frame}
        </Text>
      </Box>
    );
  }

  const items = staticLines.map(item => ({
    ...item,
    id: `${item.id}-${epoch}`,
  }));

  return (
    <Box flexDirection="column">
      <Static items={items} key={epoch}>
        {item => <Text key={item.id}>{item.text}</Text>}
      </Static>
      <Text color="green">&gt; ready (epoch={epoch})</Text>
    </Box>
  );
}

render(<App />);
