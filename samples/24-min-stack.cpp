// input: ["MinStack","push","push","push","getMin","pop","top","getMin"]
// input: [[],[-2],[0],[-3],[],[],[],[]]
// expected: [null,null,null,null,-3,null,0,-2]
class MinStack {
    stack<int> st;
    stack<int> mins;
public:
    MinStack() {}

    void push(int val) {
        st.push(val);
        if (mins.empty() || val <= mins.top()) mins.push(val);
    }

    void pop() {
        if (st.top() == mins.top()) mins.pop();
        st.pop();
    }

    int top() { return st.top(); }

    int getMin() { return mins.top(); }
};
