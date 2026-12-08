// input: temperatures = [73,74,75,71,69,72,76,73]
// input: temperatures = [30,40,50,60]
// expected: [1,1,4,2,1,1,0,0]
// expected: [1,1,1,0]
class Solution {
public:
    vector<int> dailyTemperatures(vector<int>& temperatures) {
        int n = temperatures.size();
        vector<int> answer(n, 0);
        stack<int> st;  // indexes of days still waiting for a warmer day
        for (int i = 0; i < n; i++) {
            while (!st.empty() && temperatures[i] > temperatures[st.top()]) {
                int j = st.top();
                st.pop();
                answer[j] = i - j;
            }
            st.push(i);
        }
        return answer;
    }
};
