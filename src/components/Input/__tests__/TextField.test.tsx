import React from "react";
import { Platform, TextInput } from "react-native";
import renderer, { act } from "react-test-renderer";
import TextField from "../TextField";

// react-test-renderer ships without typings in this repo; describe only what these tests use.
type InputInstance = {
  props: {
    value?: string;
    defaultValue?: string;
    onChangeText: (text: string) => void;
  };
  instance: { setNativeProps: jest.Mock };
};
type Tree = {
  root: { findByType: (type: unknown) => InputInstance };
  update: (element: React.ReactElement) => void;
};

const render = (element: React.ReactElement): Tree => {
  let tree!: Tree;
  act(() => {
    tree = renderer.create(element) as unknown as Tree;
  });
  return tree;
};

const getInput = (tree: Tree) => tree.root.findByType(TextInput);

// The jest-preset TextInput mock exposes setNativeProps as a jest.fn on the instance the ref points to.
const getSetNativeProps = (tree: Tree): jest.Mock => {
  const setNativeProps = getInput(tree).instance.setNativeProps;
  setNativeProps.mockClear();
  return setNativeProps;
};

describe("TextField on iOS", () => {
  it("runs on the iOS platform", () => {
    expect(Platform.OS).toBe("ios");
  });

  it("uses defaultValue (uncontrolled) for non-password fields on iOS", () => {
    const tree = render(<TextField value="홍" onChangeText={jest.fn()} />);
    const input = getInput(tree);

    expect(input.props.defaultValue).toBe("홍");
    expect(input.props.value).toBeUndefined();
  });

  it("does not push text back to native while the user is typing", () => {
    const onChangeText = jest.fn();
    const tree = render(<TextField value="홍" onChangeText={onChangeText} />);
    const setNativeProps = getSetNativeProps(tree);

    act(() => {
      getInput(tree).props.onChangeText("홍기");
    });
    act(() => {
      tree.update(<TextField value="홍기" onChangeText={onChangeText} />);
    });

    expect(onChangeText).toHaveBeenCalledWith("홍기");
    expect(setNativeProps).not.toHaveBeenCalled();
  });

  it("pushes external value changes to native text", () => {
    const onChangeText = jest.fn();
    const tree = render(<TextField value="" onChangeText={onChangeText} />);
    const setNativeProps = getSetNativeProps(tree);

    act(() => {
      getInput(tree).props.onChangeText("0101234");
    });
    act(() => {
      tree.update(<TextField value="010-1234" onChangeText={onChangeText} />);
    });
    act(() => {
      tree.update(<TextField value="" onChangeText={onChangeText} />);
    });

    expect(setNativeProps).toHaveBeenNthCalledWith(1, { text: "010-1234" });
    expect(setNativeProps).toHaveBeenNthCalledWith(2, { text: "" });
  });

  describe("caret after reformatting", () => {
    // Formats like StepItem's formatPhone: 3-3-4 digit groups joined by dashes.
    const format = (digits: string) =>
      [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6, 10)]
        .filter(Boolean)
        .join("-");

    const setup = (focused: boolean) => {
      jest.useFakeTimers();
      const onChangeText = jest.fn();
      const tree = render(
        <TextField value="010-1234" onChangeText={onChangeText} />,
      );
      const instance = getInput(tree).instance as unknown as {
        isFocused: jest.Mock;
        setSelection?: jest.Mock;
      };
      instance.isFocused.mockReturnValue(focused);
      instance.setSelection = jest.fn();

      // Insert "9" after "010-1": native shows "010-19234", the form reformats it to "010-192-34".
      act(() => {
        getInput(tree).props.onChangeText("010-19234");
      });
      act(() => {
        tree.update(
          <TextField value={format("01019234")} onChangeText={onChangeText} />,
        );
      });
      act(() => {
        jest.runOnlyPendingTimers();
      });
      return instance.setSelection;
    };

    afterEach(() => {
      jest.useRealTimers();
    });

    it("keeps the caret right after the inserted digit", () => {
      const setSelection = setup(true);

      expect(setSelection).toHaveBeenCalledTimes(1);
      expect(setSelection).toHaveBeenCalledWith(6, 6);
    });

    it("does not move the caret of an unfocused field", () => {
      const setSelection = setup(false);

      expect(setSelection).not.toHaveBeenCalled();
    });
  });

  it("keeps exam-code fields controlled", () => {
    const tree = render(
      <TextField value="AB12" isExamCode onChangeText={jest.fn()} />,
    );
    const input = getInput(tree);

    expect(input.props.value).toBe("AB12");
    expect(input.props.defaultValue).toBeUndefined();
  });

  it("leaves exam-code fields uncontrolled on Android", () => {
    const originalOS = Platform.OS;
    Object.defineProperty(Platform, "OS", {
      value: "android",
      configurable: true,
    });
    try {
      const tree = render(
        <TextField value="AB12" isExamCode onChangeText={jest.fn()} />,
      );
      expect(getInput(tree).props.defaultValue).toBe("AB12");
      expect(getInput(tree).props.value).toBeUndefined();
    } finally {
      Object.defineProperty(Platform, "OS", {
        value: originalOS,
        configurable: true,
      });
    }
  });

  it("keeps password fields controlled", () => {
    const tree = render(
      <TextField value="abc12345" secureTextEntry onChangeText={jest.fn()} />,
    );
    const input = getInput(tree);

    expect(input.props.value).toBe("abc12345");
    expect(input.props.defaultValue).toBeUndefined();
  });
});
